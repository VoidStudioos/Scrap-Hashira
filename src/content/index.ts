import { detect } from '../engines/detection';
import { startSelector } from './selector';
import type { Profile, ExtractedRecord, ImageCandidate } from '../types';
import { wait, errorText } from '../utils/core';
declare global {
  interface Window {
    __hashiraInstalled?: boolean;
  }
}
async function settle(timeout = 1200) {
  await new Promise<void>((resolve) => {
    let quiet: ReturnType<typeof setTimeout>;
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, 250);
    });
    const hard = setTimeout(done, timeout);
    function done() {
      clearTimeout(quiet);
      clearTimeout(hard);
      observer.disconnect();
      resolve();
    }
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    quiet = setTimeout(done, 250);
  });
}
if (!window.__hashiraInstalled) {
  window.__hashiraInstalled = true;
  const cancelled = new Set<string>();
  const activeRequests = new Set<string>();
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || msg.target !== 'content') return;
    if (msg.op === 'ABORT') {
      if (activeRequests.has(String(msg.requestId))) cancelled.add(String(msg.requestId));
      respond({ ok: true, data: true });
      return;
    }
    if (msg.op === 'DETECT') activeRequests.add(String(msg.requestId));
    const check = () => {
      if (cancelled.has(String(msg.requestId))) throw new Error('Analysis cancelled');
    };
    const run = async () => {
      if (typeof msg.userAgent === 'string' && msg.userAgent) {
        try {
          Object.defineProperty(navigator, 'userAgent', {
            get: () => msg.userAgent,
            configurable: true,
          });
        } catch {
          /* ignore if restricted */
        }
      }
      if (msg.op === 'SELECT') {
        startSelector(typeof msg.group === 'string' ? msg.group : 'default', msg.recordCss || '');
        return true;
      }
      if (msg.op === 'DETECT') {
        const detectOptions = {
          profiles: (msg.profiles as Profile[]) || [],
          profileId: msg.profileId,
          candidateId: msg.candidateId,
          candidateIds: msg.candidateIds,
          profileIds: msg.profileIds,
          fullCapture: !!msg.fullCapture,
        };

        const accumulatedRecords = new Map<string, ExtractedRecord>();
        const accumulatedImages = new Map<string, ImageCandidate>();

        const harvest = () => {
          try {
            const current = detect(document, location.href, detectOptions);
            for (const r of current.records) {
              const key =
                r.detailUrl ||
                (r.fields.product_code as string) ||
                (r.fields.name as string) ||
                r.id;
              if (key && !accumulatedRecords.has(key)) accumulatedRecords.set(key, r);
            }
            for (const img of current.images) {
              if (img.url && !accumulatedImages.has(img.url)) accumulatedImages.set(img.url, img);
            }
          } catch {
            /* harvest error during scroll is non-fatal */
          }
        };

        const scrollSteps = Math.min(Number(msg.scrollSteps) || 0, 30);
        if (scrollSteps > 0) {
          harvest();
          for (let i = 0; i < scrollSteps; i++) {
            check();
            window.scrollBy(0, Math.max(400, window.innerHeight * 0.8));
            await settle(450);
            harvest();
          }
        }

        for (let i = 0; i < Math.min(Number(msg.loadMoreClicks) || 0, 20); i++) {
          check();
          const data = detect(document, location.href);
          if (!data.loadMore) break;
          const button = document.querySelector<HTMLElement>(data.loadMore);
          if (!button || button.matches('[disabled],[aria-disabled="true"]')) break;
          button.click();
          await settle(900);
          harvest();
        }

        const autoPages = Math.min(Math.max(1, Number(msg.autoPages) || 1), 10);
        if (autoPages > 1) {
          harvest();
          for (let p = 2; p <= autoPages; p++) {
            check();
            const nextButton =
              document.querySelector<HTMLElement>(
                'a[rel="next"], a.next, [class*="pagination"] a:last-child, button[aria-label*="next" i], button:has([class*="next" i])',
              ) ||
              [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find((a) =>
                /^(next|بعدی|صفحه بعد|صفحه بعدی|›|»|→)$/i.test(a.textContent?.trim() || '') ||
                /next/i.test(a.getAttribute('aria-label') || ''),
              );
            if (!nextButton || nextButton.matches('[disabled],[aria-disabled="true"]')) break;
            nextButton.click();
            await settle(1500);
            harvest();
          }
        }

        await settle();
        check();
        const data = detect(document, location.href, detectOptions);

        if (accumulatedRecords.size > data.records.length) {
          for (const r of data.records) {
            const key =
              r.detailUrl ||
              (r.fields.product_code as string) ||
              (r.fields.name as string) ||
              r.id;
            accumulatedRecords.set(key, r);
          }
          data.records = [...accumulatedRecords.values()];
        }
        if (accumulatedImages.size > data.images.length) {
          for (const img of data.images) {
            accumulatedImages.set(img.url, img);
          }
          data.images = [...accumulatedImages.values()];
        }

        return data;
      }
      if (msg.op === 'PING') return { url: location.href };
      throw new Error('Unknown content command');
    };
    void run()
      .then((data) => respond({ ok: true, data }))
      .catch((e) => respond({ ok: false, error: errorText(e) }))
      .finally(() => {
        cancelled.delete(String(msg.requestId));
        activeRequests.delete(String(msg.requestId));
      });
    return true;
  });
}
// Give late framework hydration one turn before any caller requests analysis.
void wait(0);

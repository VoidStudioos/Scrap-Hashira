import { detect } from '../engines/detection';
import { startSelector } from './selector';
import type { Profile, ExtractedRecord, ImageCandidate, TableData } from '../types';
import { wait, errorText } from '../utils/core';
import { canonical, webUrl } from '../security/policy';
import { parseCustomHeaders } from '../utils/headers';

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

function recordKey(r: ExtractedRecord): string {
  return (
    r.detailUrl ||
    (typeof r.fields.product_code === 'string' && r.fields.product_code) ||
    (typeof r.fields.name === 'string' && r.fields.name) ||
    r.id
  );
}

function findNextPaginationElement(doc: Document): HTMLElement | null {
  const explicit =
    doc.querySelector<HTMLElement>(
      'a[rel="next"], link[rel="next"], [aria-label*="next" i], [aria-label*="بعد" i], a[class*="pagination-next" i], button[class*="pagination-next" i], a[class*="next-page" i], button[class*="next-page" i], .pagination .next a, .pagination .next button, .pager-next a, a.next, button.next, [class*="pagination"] a:last-child, button:has([class*="next" i])',
    ) ||
    [...doc.querySelectorAll<HTMLElement>('a[href], button, [role="button"]')].find(
      (a) =>
        !a.matches('[disabled],[aria-disabled="true"],.disabled') &&
        (/^(next|next page|بعدی|صفحه بعد|صفحه بعدی|›|»|→)$/i.test(a.textContent?.trim() || '') ||
          /next/i.test(a.getAttribute('aria-label') || '')),
    );
  if (explicit && !explicit.matches('[disabled],[aria-disabled="true"],.disabled')) {
    return explicit;
  }

  // Fallback: numbered pagination (find active page number N, return link/button N + 1)
  const pager = doc.querySelector('[class*="pagination"], [class*="pager"], nav[aria-label*="page" i]');
  if (pager) {
    const active = pager.querySelector('.active, [aria-current="page"], [class*="current"]');
    const activeNum = Number((active?.textContent || '').replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) - (c >= '۰' ? 1776 : 1632))).trim());
    if (Number.isInteger(activeNum) && activeNum > 0) {
      const nextNum = String(activeNum + 1);
      const numTarget = [...pager.querySelectorAll<HTMLElement>('a[href], button')].find((el) => {
        const txt = (el.textContent || '')
          .replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) - (c >= '۰' ? 1776 : 1632)))
          .trim();
        return txt === nextNum && !el.matches('[disabled],[aria-disabled="true"],.disabled');
      });
      if (numTarget) return numTarget;
    }
  }
  return null;
}

function findScrollContainer(): HTMLElement | null {
  const docEl = document.scrollingElement as HTMLElement | null;
  if (docEl && docEl.scrollHeight > window.innerHeight + 60) return null;
  let best: HTMLElement | null = null;
  let maxDelta = 60;
  for (const el of document.querySelectorAll<HTMLElement>('main, section, div')) {
    const delta = el.scrollHeight - el.clientHeight;
    if (delta > maxDelta) {
      const ov = getComputedStyle(el).overflowY;
      if (ov === 'auto' || ov === 'scroll') {
        maxDelta = delta;
        best = el;
      }
    }
  }
  return best;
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
        const safeHeaders = parseCustomHeaders(
          typeof msg.customHeaders === 'string' ? msg.customHeaders : undefined,
        );

        const accumulatedRecords = new Map<string, ExtractedRecord>();
        const accumulatedImages = new Map<string, ImageCandidate>();
        const accumulatedTables = new Map<string, TableData>();

        const mergeDetection = (current: ReturnType<typeof detect>) => {
          for (const r of current.records) {
            const key = recordKey(r);
            if (key && !accumulatedRecords.has(key)) accumulatedRecords.set(key, r);
          }
          for (const img of current.images) {
            if (img.url && !accumulatedImages.has(img.url)) accumulatedImages.set(img.url, img);
          }
          for (const t of current.tables) {
            if (t.id && !accumulatedTables.has(t.id)) accumulatedTables.set(t.id, t);
          }
        };

        const harvest = (doc: Document = document, pageUrl: string = location.href) => {
          try {
            mergeDetection(detect(doc, pageUrl, detectOptions));
          } catch {
            /* harvest error during scroll/pagination is non-fatal */
          }
        };

        const scrollSteps = Math.min(Number(msg.scrollSteps) || 0, 30);
        if (scrollSteps > 0) {
          harvest();
          const container = findScrollContainer();
          let staleScrolls = 0;
          for (let i = 0; i < scrollSteps; i++) {
            check();
            const beforeCount = accumulatedRecords.size;
            const stepPx = Math.max(400, window.innerHeight * 0.8);
            if (container) {
              container.scrollBy(0, stepPx);
            } else {
              window.scrollBy(0, stepPx);
            }
            await settle(450);
            harvest();
            const atBottom = container
              ? container.scrollTop + container.clientHeight >= container.scrollHeight - 20
              : window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 20;
            if (accumulatedRecords.size === beforeCount && atBottom) {
              if (++staleScrolls >= 2) break;
            } else {
              staleScrolls = 0;
            }
          }
        }

        const loadMoreClicks = Math.min(Number(msg.loadMoreClicks) || 0, 20);
        for (let i = 0; i < loadMoreClicks; i++) {
          check();
          const data = detect(document, location.href);
          if (!data.loadMore) break;
          const button = document.querySelector<HTMLElement>(data.loadMore);
          if (!button || button.matches('[disabled],[aria-disabled="true"]')) break;
          button.click();
          await settle(900);
          harvest();
        }

        const autoPages = Math.min(Math.max(1, Number(msg.autoPages) || 1), 20);
        let paginatedPages = 1;
        if (autoPages > 1) {
          harvest();
          const visitedUrls = new Set<string>([canonical(location.href) || location.href]);
          let currentDoc: Document = document;
          let currentUrl: string = location.href;

          for (let p = 2; p <= autoPages; p++) {
            check();
            const nextEl = findNextPaginationElement(currentDoc);
            if (!nextEl || nextEl.matches('[disabled],[aria-disabled="true"]')) break;

            const rawHref = nextEl.getAttribute('href')?.trim() || '';
            const resolvedHref =
              rawHref && !rawHref.startsWith('#') && !/^javascript:/i.test(rawHref)
                ? webUrl(rawHref, currentUrl)
                : undefined;
            const canonHref = resolvedHref ? canonical(resolvedHref) : undefined;

            if (
              resolvedHref &&
              canonHref &&
              new URL(resolvedHref).origin === location.origin &&
              !visitedUrls.has(canonHref)
            ) {
              // Fetch next page HTML in-place so full-page navigation never tears down the content script channel.
              try {
                const res = await fetch(resolvedHref, {
                  credentials: 'include',
                  headers: safeHeaders,
                  signal: AbortSignal.timeout(10000),
                });
                if (!res.ok) break;
                const ct = res.headers.get('content-type') || '';
                if (!ct.includes('html') && !ct.includes('xml') && ct !== '') break;
                const html = (await res.text()).slice(0, 4_000_000);
                const nextDoc = new DOMParser().parseFromString(html, 'text/html');
                visitedUrls.add(canonHref);
                harvest(nextDoc, resolvedHref);
                currentDoc = nextDoc;
                currentUrl = resolvedHref;
                paginatedPages++;
                continue;
              } catch {
                break;
              }
            }

            if (currentDoc !== document) break;
            const prevCount = accumulatedRecords.size;
            const prevUrl = location.href;
            nextEl.click();
            await settle(1400);
            harvest();
            if (accumulatedRecords.size === prevCount && location.href === prevUrl) {
              break;
            }
            paginatedPages++;
          }
        }

        await settle();
        check();
        const data = detect(document, location.href, detectOptions);

        if (
          scrollSteps > 0 ||
          loadMoreClicks > 0 ||
          paginatedPages > 1 ||
          accumulatedRecords.size > data.records.length
        ) {
          mergeDetection(data);
          if (accumulatedRecords.size) data.records = [...accumulatedRecords.values()];
          if (accumulatedImages.size) data.images = [...accumulatedImages.values()];
          if (accumulatedTables.size) data.tables = [...accumulatedTables.values()];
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

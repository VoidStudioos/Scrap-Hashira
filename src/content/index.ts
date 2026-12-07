// Hashira Scraper Content Script Coordinator
import { AutoDetector } from '../engines/detection/autoDetector';
import { SiteExplorer } from '../engines/explorer/siteExplorer';
import { ImageDiscovery } from '../engines/images/imageDiscovery';
import { VisualElementSelector } from './visualSelector';
import { LearningEngine } from '../engines/learning/learningEngine';
import { DataNormalizer } from '../engines/normalization/dataNormalizer';
import { PaginationController } from '../engines/crawler/paginationController';

let activeSelector: VisualElementSelector | null = null;

// Message dispatcher listening for commands from SidePanel, Popup, or Background
if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const { action, payload } = message;

    switch (action) {
      case 'PING': {
        sendResponse({ success: true, timestamp: Date.now() });
        return;
      }

      case 'DETECT_PAGE_DATA': {
        const detection = AutoDetector.detect(document, window.location.href);
        sendResponse({ success: true, data: detection });
        return;
      }

      case 'EXPLORE_SITE': {
        const siteTree = SiteExplorer.explorePage(document, window.location.href, payload);
        sendResponse({ success: true, data: siteTree });
        return;
      }

      case 'DISCOVER_IMAGES': {
        const images = ImageDiscovery.discoverImages(document, payload?.jobId || '', window.location.href);
        sendResponse({ success: true, data: images });
        return;
      }

      case 'START_VISUAL_SELECTOR': {
        if (activeSelector) {
          activeSelector.deactivate();
        }
        activeSelector = new VisualElementSelector({
          onElementSelected: (data) => {
            chrome.runtime.sendMessage({ action: 'VISUAL_ELEMENT_SELECTED', payload: data }, () => {
              void chrome.runtime.lastError;
            });
          },
          onClosed: () => {
            chrome.runtime.sendMessage({ action: 'VISUAL_SELECTOR_CLOSED' }, () => {
              void chrome.runtime.lastError;
            });
          },
        });
        activeSelector.activate();
        sendResponse({ success: true, message: 'Visual selector activated' });
        return;
      }

      case 'STOP_VISUAL_SELECTOR': {
        if (activeSelector) {
          activeSelector.deactivate();
          activeSelector = null;
        }
        sendResponse({ success: true, message: 'Visual selector deactivated' });
        return;
      }

      case 'UPDATE_SELECTOR_HIGHLIGHT': {
        if (activeSelector && payload?.selector) {
          const res = activeSelector.highlightBySelector(payload.selector);
          sendResponse({ success: true, count: res.count, items: res.items });
          return;
        }
        sendResponse({ success: false });
        return;
      }

      case 'EXTRACT_BY_RULES': {
        const { recordSelector, fieldSelectors, jobId, recordIndexOffset = 0 } = payload;
        const records = extractRecordsFromDom(recordSelector, fieldSelectors, jobId || '', recordIndexOffset);
        sendResponse({ success: true, data: records });
        return;
      }

      case 'DISCOVER_DETAIL_LINKS': {
        const { pattern = '' } = payload || {};
        const links = discoverDetailLinksFromDom(pattern);
        sendResponse({ success: true, data: links });
        return;
      }

      case 'TRIGGER_SCROLL': {
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
        setTimeout(() => {
          sendResponse({ success: true, height: document.body.scrollHeight });
        }, 800);
        return true;
      }

      case 'DETECT_PAGINATION': {
        const info = PaginationController.detectPagination(document, window.location.href);
        sendResponse({
          success: true,
          data: {
            type: info.type,
            hasMorePages: info.hasMorePages,
            targetUrl: info.targetUrl,
          },
        });
        return;
      }

      case 'CLICK_NEXT_PAGE': {
        const info = PaginationController.detectPagination(document, window.location.href);
        if (!info.targetElement) {
          sendResponse({ success: false, error: 'NO_NEXT_BUTTON' });
          return;
        }
        const clicked = PaginationController.clickElement(info.targetElement);
        sendResponse({
          success: clicked,
          type: info.type,
          targetUrl: info.targetUrl,
        });
        return;
      }

      case 'AUTO_EXTRACT_AND_PAGINATE': {
        const { recordSelector, fieldSelectors, jobId, maxPages = 5, pageDelayMs = 1500 } = payload;
        (async () => {
          let currentPage = 1;
          const allRecords: any[] = [];
          const seenFingerprints = new Set<string>();

          while (currentPage <= maxPages) {
            // 1. Extract records on current view
            const currentBatch = extractRecordsFromDom(recordSelector, fieldSelectors, jobId || '');
            const pageFingerprint = currentBatch.map((r) => r.title).join('|');

            if (pageFingerprint && !seenFingerprints.has(pageFingerprint)) {
              seenFingerprints.add(pageFingerprint);
              allRecords.push(...currentBatch);
            }

            if (currentPage >= maxPages) break;

            // 2. Detect next page element
            const pagination = PaginationController.detectPagination(document, window.location.href);
            if (!pagination.hasMorePages || !pagination.targetElement) {
              break;
            }

            // 3. Click next element
            const prevCount = document.querySelectorAll(recordSelector).length;
            const prevUrl = window.location.href;
            const clicked = PaginationController.clickElement(pagination.targetElement);
            if (!clicked) break;

            // 4. Wait for page load / DOM change
            await new Promise((r) => setTimeout(r, pageDelayMs));

            // If URL changed, browser navigated to another page
            if (window.location.href !== prevUrl) {
              break;
            }

            // If load more / ajax, check if new items appeared
            const newCount = document.querySelectorAll(recordSelector).length;
            if (pagination.type === 'load_more' && newCount <= prevCount) {
              break;
            }

            currentPage++;
          }

          sendResponse({ success: true, data: allRecords, pagesProcessed: currentPage });
        })();
        return true;
      }

      default:
        sendResponse({ success: false, error: `Unknown action: ${action}` });
        return;
    }
  });
}

function discoverDetailLinksFromDom(pattern: string): { title: string; url: string; thumbUrl?: string }[] {
  const patterns = pattern
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
      return new RegExp(escaped, 'i');
    });

  const seen = new Set<string>();
  const results: { title: string; url: string; thumbUrl?: string }[] = [];
  const anchors = Array.from(document.querySelectorAll('a[href]')) as HTMLAnchorElement[];

  for (const a of anchors) {
    const rawHref = a.getAttribute('href') || '';
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:') || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) {
      continue;
    }

    let resolved = rawHref;
    try {
      resolved = new URL(rawHref, window.location.href).href;
    } catch {
      continue;
    }

    if (seen.has(resolved)) continue;

    // Match pattern against pathname+search or full URL
    let pathPlusSearch = resolved;
    try {
      const u = new URL(resolved);
      if (u.origin !== window.location.origin) continue;
      pathPlusSearch = u.pathname + u.search;
    } catch {}

    const matches =
      patterns.length === 0 ||
      patterns.some((rx) => rx.test(pathPlusSearch) || rx.test(resolved));

    if (!matches) continue;

    seen.add(resolved);
    const img = a.querySelector('img') || a.closest('[class*="product"], [class*="item"], [class*="card"], li, article')?.querySelector('img');
    const thumbRaw = img?.getAttribute('src') || img?.getAttribute('data-src') || '';
    let thumbUrl: string | undefined;
    if (thumbRaw) {
      try {
        thumbUrl = new URL(thumbRaw, window.location.href).href;
      } catch {}
    }

    const title = DataNormalizer.normalizeText(
      a.getAttribute('title') || a.textContent || img?.getAttribute('alt') || ''
    ) || pathPlusSearch;

    results.push({ title, url: resolved, thumbUrl });
  }

  return results;
}

function extractRecordsFromDom(
  recordSelector: string,
  fieldSelectors: any[],
  jobId: string,
  recordIndexOffset: number = 0
) {
  if (recordSelector === '__MULTI_COLUMN_ZIP__' && Array.isArray(fieldSelectors) && fieldSelectors.length > 0) {
    const columns = fieldSelectors.map((rule) => {
      const key = rule.field || rule.name || 'value';
      let matched: Element[] = [];
      try {
        matched = Array.from(document.querySelectorAll(rule.cssSelector));
      } catch {}
      return { key, rule, matched };
    });

    const rowCount = Math.max(0, ...columns.map((c) => c.matched.length));
    const zipResults: any[] = [];
    for (let idx = 0; idx < rowCount; idx++) {
      const rawData: Record<string, any> = {};
      const images: any[] = [];
      for (const col of columns) {
        const targetEl = col.matched[idx];
        const val = targetEl ? LearningEngine.getElementValue(targetEl, col.rule.attribute) : '';
        rawData[col.key] = val;
        if (targetEl && (col.rule.attribute === 'src' || targetEl.tagName.toLowerCase() === 'img' || col.key === 'image')) {
          if (val) {
            let resolvedImg = val;
            try {
              resolvedImg = new URL(val, window.location.href).href;
            } catch {}
            images.push({
              jobId,
              sourceUrl: resolvedImg,
              resolvedUrl: resolvedImg,
              fileName: `img_${recordIndexOffset + idx + 1}.jpg`,
              classification: 'product',
              confidence: 0.9,
              status: 'discovered',
              downloadAttempts: 0,
            });
          }
        }
      }

      const norm = DataNormalizer.normalizeRecord(rawData);
      const titleCandidate =
        rawData.product_name ||
        rawData.title ||
        rawData.name ||
        Object.values(rawData).find((v) => typeof v === 'string' && v.trim().length > 1 && !v.startsWith('http')) ||
        `Record #${recordIndexOffset + idx + 1}`;

      zipResults.push({
        jobId,
        recordIndex: recordIndexOffset + idx,
        sourceUrl: window.location.href,
        title: String(titleCandidate).slice(0, 180),
        data: rawData,
        normalizedData: norm.normalized,
        images,
        confidence: norm.completenessScore / 100,
        extractedAt: Date.now(),
      });
    }
    return zipResults;
  }

  let elements: Element[] = [];
  try {
    elements = Array.from(document.querySelectorAll(recordSelector));
  } catch {
    elements = [];
  }
  const results: any[] = [];

  elements.forEach((el, idx) => {
    const rawData: Record<string, any> = {};

    for (const rule of fieldSelectors || []) {
      const key = rule.field || rule.name || 'value';
      rawData[key] = LearningEngine.extractFieldValue(el, { ...rule, field: key });
    }

    // Resolve relative URLs for image/url fields
    const images: any[] = [];
    const imgRaw = rawData.image || el.querySelector('img')?.getAttribute('src') || el.querySelector('img')?.getAttribute('data-src') || '';
    if (imgRaw) {
      let resolvedImg = imgRaw;
      try {
        resolvedImg = new URL(imgRaw, window.location.href).href;
      } catch {}
      rawData.image = resolvedImg;
      images.push({
        jobId,
        sourceUrl: resolvedImg,
        resolvedUrl: resolvedImg,
        fileName: `img_${recordIndexOffset + idx + 1}.jpg`,
        classification: 'product',
        confidence: 0.9,
        status: 'discovered',
        downloadAttempts: 0,
      });
    }

    if (rawData.url && typeof rawData.url === 'string' && !rawData.url.startsWith('http')) {
      try {
        rawData.url = new URL(rawData.url, window.location.href).href;
      } catch {}
    }

    const norm = DataNormalizer.normalizeRecord(rawData);
    const titleCandidate =
      rawData.product_name ||
      rawData.title ||
      rawData.name ||
      Object.values(rawData).find((v) => typeof v === 'string' && v.trim().length > 1 && !v.startsWith('http')) ||
      `Record #${recordIndexOffset + idx + 1}`;

    results.push({
      jobId,
      recordIndex: recordIndexOffset + idx,
      sourceUrl: window.location.href,
      title: String(titleCandidate).slice(0, 180),
      data: rawData,
      normalizedData: norm.normalized,
      images,
      confidence: norm.completenessScore / 100,
      extractedAt: Date.now(),
    });
  });

  return results;
}

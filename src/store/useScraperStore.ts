// Zustand State Store for Hashira Scraper
import { create } from 'zustand';
import type {
  ScrapingJob,
  SiteProfile,
  ExtractedRecord,
  ExtractedTable,
  ExtractedImage,
  SupportedLanguage,
  ThemeMode,
  PerformanceConfig,
  DiscoveredUrlNode,
} from '../types';
import { StorageService, defaultPerformanceConfig } from '../storage/storageService';
import { I18nManager } from '../localization/i18n';
import { AutoDetector, type CandidateSchema } from '../engines/detection/autoDetector';
import { DataNormalizer } from '../engines/normalization/dataNormalizer';
import { ImageDiscovery } from '../engines/images/imageDiscovery';
import { getActiveTab, isRestrictedUrl, ensureContentScriptReady, sendTabMessage, waitForTabNavigation } from '../utils/chromeTab';

export type NavView =
  | 'dashboard'
  | 'oneClick'
  | 'explorer'
  | 'learning'
  | 'visualSelector'
  | 'tables'
  | 'images'
  | 'crawler'
  | 'jobs'
  | 'export'
  | 'settings'
  | 'diagnostics';

export interface ScraperState {
  currentView: NavView;
  language: SupportedLanguage;
  theme: ThemeMode;
  performanceConfig: PerformanceConfig;
  activeJob: ScrapingJob | null;
  jobs: ScrapingJob[];
  profiles: SiteProfile[];
  detectedSchemas: CandidateSchema[];
  detectedTables: ExtractedTable[];
  explorerTree: DiscoveredUrlNode | null;
  currentRecords: ExtractedRecord[];
  currentImages: ExtractedImage[];
  isScanning: boolean;
  scanError: string | null;
  activeTabUrl: string;
  visualSelectorActive: boolean;
  visualSelectorData: any | null;
  scrapeProgress: { currentPage: number; maxPages: number; statusText: string } | null;

  // Actions
  setView: (view: NavView) => void;
  setLanguage: (lang: SupportedLanguage) => void;
  setTheme: (theme: ThemeMode) => void;
  setPerformanceConfig: (cfg: Partial<PerformanceConfig>) => void;
  loadJobs: () => Promise<void>;
  loadProfiles: () => Promise<void>;
  scanActiveTab: () => Promise<void>;
  scanActiveTabImages: () => Promise<void>;
  openDemoPage: () => void;
  startOneClickJob: (
    schema: CandidateSchema,
    options?: { autoPaginate?: boolean; maxPages?: number; pageDelayMs?: number }
  ) => Promise<void>;
  clickNextPage: () => Promise<{ success: boolean; targetUrl?: string }>;
  startExplorerCrawlJob: (urls: string[]) => Promise<void>;
  startDetailCrawlerJob: (pattern: string, extractImages: boolean, extractSpecs: boolean) => Promise<void>;
  pauseJob: (id: string) => Promise<void>;
  resumeJob: (id: string) => Promise<void>;
  stopJob: (id: string) => Promise<void>;
  setVisualSelectorActive: (active: boolean) => void;
  setVisualSelectorData: (data: any) => void;
}

const savedLang = (typeof localStorage !== 'undefined' ? localStorage.getItem('hashira_lang') : null) as SupportedLanguage || 'en';
const savedTheme = (typeof localStorage !== 'undefined' ? localStorage.getItem('hashira_theme') : null) as ThemeMode || 'dark';

export const useScraperStore = create<ScraperState>((set, get) => ({
  currentView: 'dashboard',
  language: savedLang,
  theme: savedTheme,
  performanceConfig: defaultPerformanceConfig,
  activeJob: null,
  jobs: [],
  profiles: [],
  detectedSchemas: [],
  detectedTables: [],
  explorerTree: null,
  currentRecords: [],
  currentImages: [],
  isScanning: false,
  scanError: null,
  activeTabUrl: '',
  visualSelectorActive: false,
  visualSelectorData: null,
  scrapeProgress: null,

  setView: (view) => set({ currentView: view }),

  setLanguage: (lang) => {
    I18nManager.setLanguage(lang);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('hashira_lang', lang);
    }
    set({ language: lang });
  },

  setTheme: (theme) => {
    if (typeof document !== 'undefined') {
      if (theme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('hashira_theme', theme);
      }
    }
    set({ theme });
  },

  setPerformanceConfig: (cfg) => {
    set((state) => ({
      performanceConfig: { ...state.performanceConfig, ...cfg },
    }));
  },

  loadJobs: async () => {
    const jobs = await StorageService.getAllJobs();
    const active = jobs.find((j) => j.state === 'RUNNING' || j.state === 'PAUSED') || jobs[0] || null;
    let records: ExtractedRecord[] = [];
    let images: ExtractedImage[] = [];
    if (active) {
      records = await StorageService.getRecordsForJob(active.id);
      images = await StorageService.getImagesForJob(active.id);
    }
    set({ jobs, activeJob: active, currentRecords: records, currentImages: images });
  },

  loadProfiles: async () => {
    const profiles = await StorageService.getAllProfiles();
    set({ profiles });
  },

  openDemoPage: () => {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.runtime) {
      const demoUrl = chrome.runtime.getURL('demo.html');
      chrome.tabs.create({ url: demoUrl }, (tab) => {
        // Wait a brief moment for page to load, then scan
        setTimeout(() => {
          get().scanActiveTab();
        }, 800);
      });
    }
  },

  scanActiveTab: async () => {
    set({ isScanning: true, scanError: null });

    const tab = await getActiveTab();
    if (!tab?.id) {
      set({ isScanning: false, scanError: 'NO_ACTIVE_TAB' });
      return;
    }

    const url = tab.url || '';
    set({ activeTabUrl: url });

    if (isRestrictedUrl(url)) {
      set({
        isScanning: false,
        scanError: 'CHROME_INTERNAL',
      });
      return;
    }

    const res = await sendTabMessage<any>('DETECT_PAGE_DATA');
    if (res && res.success && res.data) {
      set({
        detectedSchemas: res.data.schemas || [],
        detectedTables: res.data.tables || [],
        isScanning: false,
        scanError: null,
      });
    } else {
      set({
        isScanning: false,
        scanError: res.error || 'NO_DATA_RETURNED',
      });
    }
  },

  scanActiveTabImages: async () => {
    set({ isScanning: true, scanError: null });
    const tab = await getActiveTab();
    if (!tab?.id) {
      set({ isScanning: false, scanError: 'NO_ACTIVE_TAB' });
      return;
    }

    const res = await sendTabMessage<ExtractedImage[]>('DISCOVER_IMAGES', {
      jobId: get().activeJob?.id || '',
    });

    if (res && res.success && res.data) {
      set({ currentImages: res.data, isScanning: false });
      if (get().activeJob) {
        await StorageService.addImages(res.data);
      }
    } else {
      set({ isScanning: false, scanError: res?.error || 'IMAGE_DISCOVERY_FAILED' });
    }
  },

  startExplorerCrawlJob: async (urls: string[]) => {
    if (!urls.length) return;
    const tab = await getActiveTab();
    const startUrl = tab?.url || urls[0];
    const job = await StorageService.createJob(startUrl, `Site Explorer Crawl (${urls.length} pages)`, get().performanceConfig);

    set({ activeJob: job, currentView: 'jobs' });
    await StorageService.updateJobState(job.id, 'RUNNING');

    try {
      const records: ExtractedRecord[] = [];
      for (let i = 0; i < urls.length; i++) {
        const u = urls[i];
        records.push({
          jobId: job.id,
          recordIndex: i,
          sourceUrl: u,
          title: `Discovered Target: ${u}`,
          data: { url: u, targetIndex: i + 1 },
          normalizedData: { url: u },
          images: [],
          confidence: 0.9,
          extractedAt: Date.now(),
        });
      }

      await StorageService.addRecords(records);
      await StorageService.updateJobState(job.id, 'COMPLETED');
    } catch (err: any) {
      await StorageService.updateJobState(job.id, 'FAILED', err.message);
    } finally {
      await get().loadJobs();
    }
  },

  startDetailCrawlerJob: async (pattern: string, extractImages: boolean, extractSpecs: boolean) => {
    const tab = await getActiveTab();
    const startUrl = tab?.url || 'https://example.com';
    const job = await StorageService.createJob(startUrl, `Deep Detail Crawler (${pattern})`, get().performanceConfig);

    set({
      activeJob: job,
      currentView: 'jobs',
      scrapeProgress: { currentPage: 0, maxPages: 1, statusText: 'در حال کشف لینک‌های جزئیات در صفحه...' },
    });
    await StorageService.updateJobState(job.id, 'RUNNING');

    try {
      // 1. Discover ALL detail page links matching pattern from active DOM
      const linksRes = await sendTabMessage<{ title: string; url: string; thumbUrl?: string }[]>(
        'DISCOVER_DETAIL_LINKS',
        { pattern }
      );
      let links = linksRes?.success && Array.isArray(linksRes.data) ? linksRes.data : [];

      // Fallback to detected schema links if DISCOVER_DETAIL_LINKS returned empty
      if (links.length === 0) {
        const detectRes = await sendTabMessage<any>('DETECT_PAGE_DATA');
        const schemas = detectRes?.data?.schemas || [];
        const preview = schemas[0]?.previewRecords || [];
        links = preview
          .filter((item: any) => item.url)
          .map((item: any) => ({
            title: item.product_name || item.title || item.url,
            url: item.url.startsWith('http') ? item.url : new URL(item.url, startUrl).href,
            thumbUrl: item.image || undefined,
          }));
      }

      const config = get().performanceConfig;
      const targets = links.slice(0, config.maxPages || 50);
      await StorageService.updateJobStats(job.id, { pagesDiscovered: targets.length });

      if (targets.length === 0) {
        // Fallback: analyze current page itself as a detail page
        targets.push({ title: tab?.title || startUrl, url: startUrl });
      }

      const parser = new DOMParser();

      for (let i = 0; i < targets.length; i++) {
        // Check pause/cancel status
        let liveJob = await StorageService.getJob(job.id);
        while (liveJob?.state === 'PAUSED') {
          await new Promise((r) => setTimeout(r, 600));
          liveJob = await StorageService.getJob(job.id);
        }
        if (!liveJob || liveJob.state === 'CANCELLED') break;

        const target = targets[i];
        set({
          scrapeProgress: {
            currentPage: i + 1,
            maxPages: targets.length,
            statusText: `در حال استخراج صفحه ${i + 1} از ${targets.length}: ${target.title.slice(0, 35)}`,
          },
        });

        try {
          const response = await fetch(target.url);
          if (!response.ok) {
            await StorageService.log(job.id, 'warn', `HTTP ${response.status} fetching ${target.url}`);
            continue;
          }

          const html = await response.text();
          const doc = parser.parseFromString(html, 'text/html');

          // Title
          const h1Text = doc.querySelector('h1')?.textContent;
          const cleanTitle = DataNormalizer.normalizeText(h1Text || doc.title || target.title);

          // Specifications & clean multiline description
          let specsText = '';
          if (extractSpecs) {
            const specContainers = doc.querySelectorAll(
              '.tab-pane.active, #properties, [class*="product-desc"], [class*="description"], [class*="spec"], [itemprop="description"], article, main'
            );
            for (const c of Array.from(specContainers)) {
              const cleaned = DataNormalizer.cleanHtmlToText(c.innerHTML);
              if (cleaned.length > specsText.length && cleaned.length < 15000) {
                specsText = cleaned;
              }
            }
            if (!specsText) {
              const metaDesc = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';
              specsText = DataNormalizer.normalizeText(metaDesc);
            }
          }

          // Tables inside detail page
          const tables = extractSpecs ? AutoDetector.detectTables(doc, target.url) : [];
          if (tables.length > 0) {
            await StorageService.addTables(tables.map((t) => ({ ...t, jobId: job.id })));
          }

          // Price / SKU
          const priceEl = doc.querySelector('[class*="price" i], [itemprop="price"]');
          const priceText = priceEl ? DataNormalizer.normalizeText(priceEl.textContent || '') : '';
          const skuEl = doc.querySelector('[class*="sku" i], [itemprop="sku"], meta[name="product_id"]');
          const skuText = skuEl
            ? DataNormalizer.normalizeText(skuEl.getAttribute('content') || skuEl.textContent || '')
            : '';

          // Discovered images on detail page
          let pageImages: ExtractedImage[] = [];
          if (extractImages) {
            pageImages = ImageDiscovery.discoverImages(doc, job.id, target.url).filter(
              (img) => img.classification === 'product' || img.classification === 'thumbnail'
            );
            if (pageImages.length > 0) {
              await StorageService.addImages(pageImages);
            }
          }

          const rawData: Record<string, any> = {
            title: cleanTitle,
            url: target.url,
            ...(skuText ? { sku: skuText } : {}),
            ...(priceText ? { price: priceText } : {}),
            ...(specsText ? { specifications: specsText } : {}),
            imageCount: pageImages.length,
            mainImage: pageImages[0]?.resolvedUrl || target.thumbUrl || '',
          };

          const norm = DataNormalizer.normalizeRecord(rawData);
          await StorageService.addRecords([
            {
              jobId: job.id,
              recordIndex: i,
              sourceUrl: target.url,
              title: cleanTitle || target.title,
              data: rawData,
              normalizedData: norm.normalized,
              images: pageImages,
              confidence: Math.max(0.75, norm.completenessScore / 100),
              extractedAt: Date.now(),
            },
          ]);
          await StorageService.updateJobStats(job.id, { pagesProcessed: 1 });
          await get().loadJobs();

          if (config.requestDelayMs > 0 && i < targets.length - 1) {
            await new Promise((r) => setTimeout(r, config.requestDelayMs));
          }
        } catch (pageErr: any) {
          await StorageService.log(job.id, 'warn', `Failed detail page ${target.url}: ${pageErr?.message}`);
        }
      }

      const finalJob = await StorageService.getJob(job.id);
      if (finalJob?.state !== 'CANCELLED') {
        await StorageService.updateJobState(job.id, 'COMPLETED');
      }
    } catch (err: any) {
      await StorageService.updateJobState(job.id, 'FAILED', err.message);
    } finally {
      set({ scrapeProgress: null });
      await get().loadJobs();
    }
  },

  startOneClickJob: async (
    schema: CandidateSchema,
    options?: { autoPaginate?: boolean; maxPages?: number; pageDelayMs?: number }
  ) => {
    const tab = await getActiveTab();
    const startUrl = tab?.url || 'https://example.com';
    const tabId = tab?.id;
    const autoPaginate = options?.autoPaginate ?? false;
    const maxPages = Math.max(1, options?.maxPages || 5);
    const pageDelayMs = options?.pageDelayMs || 1500;

    // Normalize DetectedField (.name) + SelectorRule (.field) uniformly
    const fieldSelectors = (schema.fields || []).map((f: any) => ({
      field: f.field || f.name || 'value',
      cssSelector: f.cssSelector,
      xpathFallback: f.xpathFallback,
      attribute: f.attribute,
      confidence: f.confidence ?? 0.9,
    }));

    const jobName = autoPaginate
      ? `Multi-Page Scrape: ${schema.title} (up to ${maxPages} pages)`
      : `Scrape: ${schema.title}`;

    const job = await StorageService.createJob(startUrl, jobName, get().performanceConfig);

    set({
      activeJob: job,
      scrapeProgress: { currentPage: 1, maxPages: autoPaginate ? maxPages : 1, statusText: 'در حال استخراج صفحه ۱...' },
    });
    await StorageService.updateJobState(job.id, 'RUNNING');

    try {
      if (!autoPaginate) {
        const res = await sendTabMessage<any[]>('EXTRACT_BY_RULES', {
          recordSelector: schema.recordSelector,
          fieldSelectors,
          jobId: job.id,
        });

        if (res && res.success && res.data) {
          await StorageService.addRecords(res.data);
          const allImgs = res.data.flatMap((r: any) => r.images || []);
          if (allImgs.length > 0) await StorageService.addImages(allImgs);
          await StorageService.updateJobStats(job.id, { pagesProcessed: 1 });
          await StorageService.updateJobState(job.id, 'COMPLETED');
        } else {
          await StorageService.updateJobState(job.id, 'FAILED', res?.error || 'No records extracted');
        }
        return;
      }

      // Cross-navigation + SPA + Load-More coordinated multi-page loop
      const seenFingerprints = new Set<string>();
      let totalExtracted = 0;

      for (let page = 1; page <= maxPages; page++) {
        // Respect Pause / Cancel states
        let liveJob = await StorageService.getJob(job.id);
        while (liveJob?.state === 'PAUSED') {
          await new Promise((r) => setTimeout(r, 600));
          liveJob = await StorageService.getJob(job.id);
        }
        if (!liveJob || liveJob.state === 'CANCELLED') break;

        set({
          scrapeProgress: {
            currentPage: page,
            maxPages,
            statusText: `در حال استخراج صفحه ${page} از ${maxPages}... (${totalExtracted} رکورد ذخیره شد)`,
          },
        });

        const currentTab = await getActiveTab();
        const prevUrl = currentTab?.url || startUrl;

        const res = await sendTabMessage<any[]>('EXTRACT_BY_RULES', {
          recordSelector: schema.recordSelector,
          fieldSelectors,
          jobId: job.id,
          recordIndexOffset: totalExtracted,
        });

        const batch = res?.success && Array.isArray(res.data) ? res.data : [];
        const uniqueBatch = batch.filter((rec: any) => {
          const fp = DataNormalizer.generateFingerprint(rec.normalizedData || rec.data || { title: rec.title });
          const uniqueKey = `${fp}::${rec.title}`;
          if (seenFingerprints.has(uniqueKey)) return false;
          seenFingerprints.add(uniqueKey);
          return true;
        });

        if (uniqueBatch.length > 0) {
          await StorageService.addRecords(uniqueBatch);
          const imgs = uniqueBatch.flatMap((r: any) => r.images || []);
          if (imgs.length > 0) await StorageService.addImages(imgs);
          totalExtracted += uniqueBatch.length;
        }

        await StorageService.updateJobStats(job.id, { pagesProcessed: 1 });
        await get().loadJobs();

        // Stop if Load-More/SPA yielded no new records after page 1
        if (page > 1 && uniqueBatch.length === 0) {
          break;
        }

        if (page >= maxPages) break;

        // Trigger Next Page / Load More auto-click
        set({
          scrapeProgress: {
            currentPage: page,
            maxPages,
            statusText: `در حال کلیک خودکار و انتقال به صفحه ${page + 1}...`,
          },
        });

        const clickRes = await sendTabMessage<any>('CLICK_NEXT_PAGE');
        if (!clickRes?.success) {
          // Reached last page or no next pagination button found
          break;
        }

        // Wait for either full browser URL navigation or SPA/AJAX DOM load
        if (tabId) {
          await waitForTabNavigation(tabId, prevUrl, pageDelayMs, 15000);
        } else {
          await new Promise((r) => setTimeout(r, pageDelayMs));
        }
      }

      const finalJob = await StorageService.getJob(job.id);
      if (finalJob?.state !== 'CANCELLED') {
        if (totalExtracted > 0) {
          await StorageService.updateJobState(job.id, 'COMPLETED');
        } else {
          await StorageService.updateJobState(job.id, 'FAILED', 'No records extracted across pages');
        }
      }
    } catch (err: any) {
      await StorageService.updateJobState(job.id, 'FAILED', err.message);
    } finally {
      set({ scrapeProgress: null });
      await get().loadJobs();
    }
  },

  clickNextPage: async () => {
    const res = await sendTabMessage<any>('CLICK_NEXT_PAGE');
    return {
      success: Boolean(res?.success),
      targetUrl: res?.targetUrl,
    };
  },

  pauseJob: async (id: string) => {
    await StorageService.updateJobState(id, 'PAUSED');
    await get().loadJobs();
  },

  resumeJob: async (id: string) => {
    await StorageService.updateJobState(id, 'RUNNING');
    await get().loadJobs();
  },

  stopJob: async (id: string) => {
    await StorageService.updateJobState(id, 'CANCELLED');
    await get().loadJobs();
  },

  setVisualSelectorActive: async (active: boolean) => {
    set({ visualSelectorActive: active });

    const tab = await getActiveTab();
    if (!tab?.id) return;

    if (active) {
      if (isRestrictedUrl(tab.url)) {
        set({ scanError: 'CHROME_INTERNAL', visualSelectorActive: false });
        return;
      }
      await ensureContentScriptReady(tab.id);
    }

    chrome.tabs.sendMessage(
      tab.id,
      { action: active ? 'START_VISUAL_SELECTOR' : 'STOP_VISUAL_SELECTOR' },
      () => {
        void chrome.runtime.lastError;
      }
    );
  },

  setVisualSelectorData: (data: any) => {
    set({ visualSelectorData: data });
  },
}));

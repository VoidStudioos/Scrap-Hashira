import { discoverVideos } from '../images/video';
import { analyzeSemantics } from '../semantics';
import type { Detection, ExtractedRecord, Profile, SchemaCandidate } from '../../types';
import { adapters } from './adapters';
import { extractTables } from './tables';
import { collectRoots, queryAllDeep } from './dom';
import { applyProfile, matchingProfiles } from '../learning';
import { cssPath, structuralFingerprint, resolveRule } from '../learning/selectors';
import { discoverLinks } from '../explorer';
import { discoverImages, imageUrl } from '../images/discover';
import { normalizeFields, completeness, recordId, normalizeText } from '../normalization';
import { canonical, webUrl, redact, sanitizeCapture } from '../../security/policy';
import { hashText } from '../../utils/core';
function readStructured(document: Document, selector: string) {
  const out: unknown[] = [];
  for (const script of [...document.querySelectorAll(selector)].slice(0, 30)) {
    try {
      if ((script.textContent?.length || 0) < 1_000_000)
        out.push(redact(JSON.parse(script.textContent || '')));
    } catch {
      /* report non-JSON through absence, do not execute */
    }
  }
  return out;
}
function spacedElementText(el: Node, multiline = false): string {
  const blockTags = new Set([
    'DIV',
    'P',
    'LI',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'TR',
    'SECTION',
    'ARTICLE',
    'HEADER',
    'FOOTER',
    'BR',
    'HR',
    'DT',
    'DD',
  ]);
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const val = node.nodeValue || '';
      if (val.trim()) parts.push(val);
      return;
    }
    if (node.nodeType !== 1) return;
    const elNode = node as Element;
    const tag = elNode.tagName;
    if (['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(tag)) return;
    if (tag === 'BR') {
      parts.push(multiline ? '\n' : ' ');
      return;
    }
    const isBlock = blockTags.has(tag);
    if (isBlock) parts.push(multiline ? '\n' : ' ');
    for (const child of [...node.childNodes]) walk(child);
    if (elNode.shadowRoot) {
      for (const sChild of [...elNode.shadowRoot.childNodes]) walk(sChild);
    }
    if (isBlock) parts.push(multiline ? '\n' : ' ');
  };
  walk(el);
  return normalizeText(parts.join(' '), multiline);
}

function cleanCardName(rawText: string, excludes: (string | undefined | null)[]): string {
  let text = normalizeText(rawText);
  for (const ex of excludes) {
    if (ex && ex.length >= 2) {
      text = text.replace(normalizeText(ex), ' ');
    }
  }
  return text
    .replace(
      /(?:افزودن به سبد خرید|افزودن به سبد|سبد خرید|خرید آنلاین|مشاهده جزئیات|مشاهده محصول|اطلاعات بیشتر|خرید اینترنتی|تومان|ریال|Add to cart|Buy now|Quick view)/gi,
      ' ',
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 250);
}

function rowToRecordFields(tr: Element): Record<string, unknown> {
  const cells = [...tr.children].filter((c) => ['TD', 'TH'].includes(c.tagName));
  const raw: Record<string, unknown> = {};

  const table = tr.closest('table');
  let headerTexts: string[] = [];
  if (table) {
    const ths = [...table.querySelectorAll('thead th, thead td')];
    if (ths.length >= cells.length) {
      headerTexts = ths.map((th) => normalizeText(th.textContent || ''));
    } else {
      const firstRow = table.querySelector('tr');
      if (firstRow && firstRow !== tr) {
        const firstRowCells = [...firstRow.children].filter((c) =>
          ['TH', 'TD'].includes(c.tagName),
        );
        if (
          firstRowCells.some((c) => c.tagName === 'TH') ||
          firstRowCells.length === cells.length
        ) {
          headerTexts = firstRowCells.map((c) => normalizeText(c.textContent || ''));
        }
      }
    }
  }

  cells.forEach((cell, idx) => {
    const text = normalizeText(cell.textContent || '');
    if (!text) return;
    const header = headerTexts[idx];
    if (header) {
      raw[header] = text;
      if (!raw.name && /^(نام|شرح|عنوان|کالا|قطعه|title|name|description)$/iu.test(header)) {
        raw.name = text;
      } else if (
        !raw.product_code &&
        /^(کد|فنی|شماره فنی|شناسه|sku|code|part\s*no|part\s*number)$/iu.test(header)
      ) {
        raw.product_code = text;
      } else if (!raw.price && /^(قیمت|مبلغ|هزینه|price|cost)$/iu.test(header)) {
        raw.price = text;
      } else if (!raw.quantity && /^(تعداد|مقدار|واحد|qty|quantity|count)$/iu.test(header)) {
        raw.quantity = text;
      } else if (!raw.stock && /^(موجودی|وضعیت|انبار|stock|availability)$/iu.test(header)) {
        raw.stock = text;
      } else if (!raw.brand && /^(برند|سازنده|شرکت|brand|maker)$/iu.test(header)) {
        raw.brand = text;
      }
    } else {
      raw[`col_${idx + 1}`] = text;
    }
  });

  if (!raw.name || !raw.price || !raw.product_code) {
    for (let idx = 0; idx < cells.length; idx++) {
      const text = normalizeText(cells[idx]!.textContent || '');
      if (!text) continue;
      if (
        !raw.price &&
        /^(?:[۰-۹0-9\s,.]+\s*(?:تومان|ریال|تومن)?|\$\d+|\€\d+)$/i.test(text) &&
        /\d|[\u06F0-\u06F9]/.test(text)
      ) {
        raw.price = text;
        continue;
      }
      if (
        !raw.product_code &&
        /^[a-zA-Z0-9\u06F0-\u06F9._-]{4,25}$/.test(text) &&
        /\d|[\u06F0-\u06F9]/.test(text)
      ) {
        raw.product_code = text;
        continue;
      }
      if (
        !raw.stock &&
        /^(?:موجود|ناموجود|در انبار|عدم موجودی|in stock|out of stock)$/i.test(text)
      ) {
        raw.stock = text;
        continue;
      }
      if (!raw.name && text.length >= 3 && /[^\d\s,.-]/.test(text)) {
        raw.name = text;
      }
    }
  }

  return raw;
}

export function tableToRecords(
  table: { id: string; caption: string; headers: string[]; rows: string[][] },
  url: string,
): ExtractedRecord[] {
  return table.rows
    .filter((row) => row.some((c) => c && c.trim().length > 0))
    .map((row) => {
      const raw: Record<string, unknown> = {};
      table.headers.forEach((h, colIdx) => {
        const val = row[colIdx];
        if (val !== undefined && val !== '') {
          raw[h] = val;
          if (!raw.name && /^(نام|شرح|عنوان|کالا|قطعه|title|name|description)$/iu.test(h)) {
            raw.name = val;
          } else if (
            !raw.product_code &&
            /^(کد|فنی|شماره فنی|شناسه|sku|code|part\s*no|part\s*number)$/iu.test(h)
          ) {
            raw.product_code = val;
          } else if (!raw.price && /^(قیمت|مبلغ|هزینه|price|cost)$/iu.test(h)) {
            raw.price = val;
          } else if (!raw.quantity && /^(تعداد|مقدار|واحد|qty|quantity|count)$/iu.test(h)) {
            raw.quantity = val;
          } else if (!raw.stock && /^(موجودی|وضعیت|انبار|stock|availability)$/iu.test(h)) {
            raw.stock = val;
          } else if (!raw.brand && /^(برند|سازنده|شرکت|brand|maker)$/iu.test(h)) {
            raw.brand = val;
          }
        }
      });

      if (!raw.name) {
        const candidate = row.find((c) => c && c.length >= 3 && /[^\d\s,.-]/.test(c));
        if (candidate) raw.name = candidate;
      }
      if (!raw.product_code) {
        const candidate = row.find(
          (c) => /^[a-zA-Z0-9\u06F0-\u06F9._-]{4,25}$/.test(c) && /\d|[\u06F0-\u06F9]/.test(c),
        );
        if (candidate) raw.product_code = candidate;
      }

      const fields = normalizeFields(raw);
      return {
        id: recordId(url, table.id, raw),
        group: table.caption || 'Table',
        raw,
        fields,
        sourceUrl: url,
        imageUrls: [],
        confidence: 0.88,
        completeness: completeness(fields),
      };
    });
}

function cardRecord(el: Element, url: string, group: string, confidence: number): ExtractedRecord {
  let raw: Record<string, unknown> = {};

  if (el.tagName === 'TR') {
    raw = rowToRecordFields(el);
  } else {
    const title = el.querySelector(
      'h1,h2,h3,h4,[itemprop="name"],[class*="product-title"],[class*="product-name"],[class*="part-name"],[class*="part-title"],[class*="part-desc"],[class*="item-title"],[class*="item-name"],[class*="kala-title"],[class*="kala-name"],[class*="shahr"],[class*="sharh"],[class*="onvan"],[class*="title"]:not([class*="brand"]):not([class*="site"]):not([class*="cat"]):not([class*="tag"]),[class*="name"]:not([class*="brand"]):not([class*="user"]):not([class*="cat"]):not([class*="tag"]):not([class*="file"]),a[title]',
    );
    const link = el.closest('a[href]') || title?.closest('a[href]') || el.querySelector('a[href]');
    const price = el.querySelector(
      '[itemprop="price"],[data-price],[class*="price"],[class*="cost"],[class*="gheymat"],[class*="toman"],[class*="rial"],.c-price__value',
    );
    const code = el.querySelector(
      '[itemprop="sku"],[data-sku],[class*="sku"],[class*="code"],[class*="part-number"],[class*="part-no"],[class*="technical-code"],[data-part-id],[data-part-number],[class*="kala-code"],[class*="shenase"]',
    );
    const brandEl = el.querySelector(
      '[itemprop="brand"],[data-brand],[class*="brand"],[class*="sazandeh"],[class*="sherkat"]',
    );
    const stockEl = el.querySelector(
      '[itemprop="availability"],[class*="stock"],[class*="inventory"],[class*="mojoodi"]',
    );
    const carEl = el.querySelector('[class*="car-model"],[class*="vehicle"],[class*="khodro"]');

    let titleText = title ? spacedElementText(title) : '';
    if (
      !titleText &&
      link &&
      link.textContent &&
      link.textContent.trim().length <= 120 &&
      link.textContent.trim() !== el.textContent?.trim()
    ) {
      titleText = spacedElementText(link);
    }
    if (!titleText) {
      titleText =
        el.getAttribute('aria-label') ||
        el.getAttribute('title') ||
        el.querySelector('img')?.getAttribute('alt') ||
        el.querySelector('img')?.getAttribute('title') ||
        '';
    }
    if (!titleText && el.textContent) {
      titleText = cleanCardName(spacedElementText(el), [
        price?.textContent,
        code?.textContent,
        brandEl?.textContent,
        stockEl?.textContent,
      ]);
    }

    raw = {
      name: normalizeText(titleText || '').slice(0, 250),
    };

    if (price)
      raw.price =
        price.getAttribute('content') ||
        price.getAttribute('data-price') ||
        price.textContent?.trim();
    if (code)
      raw.product_code =
        code.getAttribute('content') ||
        code.getAttribute('data-sku') ||
        code.getAttribute('data-part-number') ||
        code.getAttribute('data-part-id') ||
        code.textContent?.trim();
    if (!raw.product_code && typeof raw.name === 'string') {
      const labeledCode = raw.name.match(/^([0-9۰-۹٠-٩]{1,20})\s*[-–:]\s*\S/u);
      if (labeledCode && el.querySelector('img')) raw.product_code = labeledCode[1];
    }
    if (brandEl) raw.brand = brandEl.getAttribute('content') || brandEl.textContent?.trim();
    if (stockEl) raw.stock = stockEl.getAttribute('content') || stockEl.textContent?.trim();
    if (carEl) raw.car_model = carEl.textContent?.trim();

    const desc = el.querySelector(
      '[itemprop="description"],[class*="description"],[class*="desc"],[class*="details"],[class*="summary"],[class*="tozihat"],[class*="sharh"],[class*="intro"],[class*="caption"],p',
    );
    if (desc && desc !== title) {
      const descText = normalizeText(desc.textContent || '');
      if (descText && descText !== raw.name && descText.length > 5) {
        raw.description = descText.slice(0, 1500);
      }
    }

    if (group === 'detail') {
      const paragraphs = [
        ...el.querySelectorAll(
          'p,article,[class*="content"],[class*="entry-content"],[class*="body"],[class*="post-content"]',
        ),
      ]
        .map((p) => normalizeText(p.textContent || ''))
        .filter((t) => t.length > 15);
      if (paragraphs.length) {
        raw.content = paragraphs.join('\n\n').slice(0, 10000);
      }
    }

    const specs: Record<string, string> = {};
    for (const dt of el.querySelectorAll('dt')) {
      if (dt.nextElementSibling) {
        specs[normalizeText(dt.textContent || '')] = normalizeText(
          dt.nextElementSibling.textContent || '',
        );
      }
    }
    for (const row of el.querySelectorAll(
      '[class*="spec-item"],[class*="spec-row"],[class*="attribute-row"],[class*="property-row"]',
    )) {
      const label = row.querySelector('[class*="label"],[class*="title"],[class*="key"]');
      const val = row.querySelector('[class*="value"],[class*="val"]');
      if (label && val) {
        const lText = normalizeText(label.textContent || '');
        const vText = normalizeText(val.textContent || '');
        if (lText && vText) specs[lText] = vText;
      }
    }
    if (Object.keys(specs).length) raw.specifications = specs;
  }

  const link = el.closest('a[href]') || el.querySelector('a[href]');
  const detail = link?.getAttribute('href')
    ? canonical(link.getAttribute('href')!, url)
    : undefined;
  const images = [
    ...new Set(
      [...el.querySelectorAll<HTMLImageElement>('img')].flatMap((image) =>
        [
          image.currentSrc,
          ...['src', 'data-src', 'data-original', 'data-lazy-src', 'data-image'].map((attribute) =>
            image.getAttribute(attribute),
          ),
        ].flatMap((value) => {
          const source = value && imageUrl(value, url);
          return source ? [source] : [];
        }),
      ),
    ),
  ];
  if (detail) raw.source_url = detail;
  const fields = normalizeFields(raw);
  return {
    id: recordId(
      url,
      group,
      raw.name || !images.length ? raw : { ...raw, image: images[0] },
      detail,
    ),
    group,
    raw,
    fields,
    sourceUrl: url,
    imageUrls: images,
    detailUrl: detail,
    confidence,
    completeness: completeness(fields),
  };
}
export function detect(
  document: Document,
  url: string,
  options: {
    profiles?: Profile[];
    profileId?: string;
    candidateId?: string;
    candidateIds?: string[];
    profileIds?: string[];
    fullCapture?: boolean;
  } = {},
): Detection {
  const warnings: string[] = [];
  const origin = (() => {
    try {
      return new URL(url).origin;
    } catch {
      return undefined;
    }
  })();
  const roots = collectRoots(document, origin);
  const structured = readStructured(document, 'script[type="application/ld+json"]');
  const embedded = readStructured(document, 'script[type="application/json"]');
  const candidates: SchemaCandidate[] = [];
  const groups = new Map<string, Element[]>();
  const add = (
    selector: string,
    label: string,
    confidence: number,
    explicitNodes?: Element[],
  ) => {
    try {
      const nodes = (explicitNodes || queryAllDeep(roots, selector)).slice(0, 10000);
      if (nodes.length) {
        const id = 'g_' + hashText(selector);
        if (!groups.has(id)) {
          groups.set(id, nodes);
          candidates.push({
            id,
            selector,
            label,
            count: nodes.length,
            confidence,
            fields: ['name', 'price', 'product_code', 'source_url'],
          });
        }
      }
    } catch {
      /* optional hint cannot stop generic detection */
    }
  };
  const platform = adapters.find((a) => a.matches(document));
  for (const selector of platform?.selectors || []) add(selector, platform!.id + ' records', 0.87);
  for (const selector of [
    '[itemtype*="schema.org/Product"]',
    '[data-product-id]',
    'article:has(h2,h3,img)',
    '[role="list"] > [role="listitem"]',
  ])
    add(selector, 'Semantic records', 0.82);

  let visited = 0;
  for (let rIdx = 0; rIdx < roots.length && visited < 15000; rIdx++) {
    const scopeRoot = roots[rIdx]!;
    const doc = scopeRoot as Document;
    const walkStart: Node = doc.body || doc.documentElement || (scopeRoot as Node);
    const walker = document.createTreeWalker(walkStart, NodeFilter.SHOW_ELEMENT);
    let node = walker.nextNode();
    while (node && visited++ < 15000) {
      const parent = node as Element;
      const children = [...parent.children].filter(
        (c) =>
          !['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'NAV', 'HEADER', 'FOOTER'].includes(c.tagName),
      );
      if (
        children.length >= 2 &&
        children.length <= 500 &&
        !parent.closest('nav,header,footer,table,[data-hashira-overlay]')
      ) {
        const buckets = new Map<string, Element[]>();
        for (const child of children) {
          const key = structuralFingerprint(child);
          buckets.set(key, [...(buckets.get(key) || []), child]);
        }
        for (const similar of buckets.values()) {
          if (
            similar.length >= 2 &&
            similar.length / children.length >= 0.4 &&
            (similar[0]!.textContent!.trim().length > 2 ||
              (similar[0]!.matches('li,button,[role=button],[role=treeitem]') &&
                similar[0]!.querySelector('img'))) &&
            similar[0]!.querySelector('a,img,h2,h3,h4,dl')
          ) {
            const first = similar[0]!;
            const classes = [...first.classList]
              .filter((c) => /^[a-z_-][a-z0-9_-]*$/i.test(c))
              .slice(0, 2);
            const suffix = first.tagName.toLowerCase() + classes.map((c) => '.' + c).join('');
            const prefix = rIdx === 0 ? cssPath(parent) : `sub[${rIdx}] ${cssPath(parent, scopeRoot)}`;
            const selector = prefix + ' > ' + suffix;
            const richness = first.querySelectorAll('img,h2,h3,h4,[class*="price"],dl').length;
            add(
              selector,
              (rIdx === 0 ? 'Repeated ' : 'Shadow/Frame ') + first.tagName.toLowerCase(),
              Math.min(0.88, 0.45 + Math.min(similar.length, 10) * 0.02 + richness * 0.06),
              rIdx === 0 ? undefined : similar,
            );
          }
        }
      }
      node = walker.nextNode();
    }
  }
  const hasShadowOrFrames = roots.length > 1;
  const subFrameTexts = roots
    .slice(1)
    .map((r) => {
      const d = r as Document;
      const container: Node = d.body || (r as Node);
      return container ? spacedElementText(container, true) : '';
    })
    .filter(Boolean);
  const rawMainText = hasShadowOrFrames
    ? document.body
      ? spacedElementText(document.body, true)
      : ''
    : document.body?.innerText || (document.body ? spacedElementText(document.body, true) : '');
  const text = normalizeText(
    [rawMainText, ...(hasShadowOrFrames ? subFrameTexts.filter((t) => !rawMainText.includes(t)) : [])]
      .filter(Boolean)
      .join('\n\n'),
    true,
  );

  const tables = extractTables(document, url);
  for (const table of tables) {
    if (table.rows.length >= 1) {
      const gid = 'g_' + table.id;
      if (!candidates.some((c) => c.id === gid)) {
        candidates.push({
          id: gid,
          selector: 'table',
          label: `${table.caption} (${table.rows.length} rows)`,
          count: table.rows.length,
          confidence: table.rows.length >= 2 ? 0.85 : 0.65,
          fields: table.headers.slice(0, 8),
        });
      }
    }
  }
  if (text && text.length > 30) {
    const gid = 'g_full_page_text';
    if (!candidates.some((c) => c.id === gid)) {
      candidates.push({
        id: gid,
        selector: 'body',
        label: 'متن کامل صفحه (Full Page Text)',
        count: 1,
        confidence: 0.35,
        fields: ['title', 'url', 'content', 'word_count'],
      });
    }
  }
  candidates.sort((a, b) => b.confidence - a.confidence || b.count - a.count);

  const selected = candidates.find((c) => c.id === options.candidateId) || candidates[0];
  const selectedGroups = options.candidateIds?.length
    ? candidates.filter((c) => options.candidateIds!.includes(c.id))
    : selected
      ? [selected]
      : [];
  let records: ExtractedRecord[] = selectedGroups.flatMap((c) => {
    if (c.id === 'g_full_page_text') {
      const words = text.split(/\s+/).filter(Boolean).length;
      return [
        {
          id: recordId(url, 'full_page', { url, title: document.title }),
          group: 'Full Page Text',
          raw: {
            title: document.title,
            url,
            content: text,
            word_count: words,
          },
          fields: {
            title: document.title,
            url,
            content: text,
            word_count: words,
          },
          sourceUrl: url,
          imageUrls: [],
          confidence: 0.95,
          completeness: 100,
        },
      ];
    }
    if (c.id.startsWith('g_t_')) {
      const tableId = c.id.replace(/^g_/, '');
      const t = tables.find((x) => x.id === tableId);
      return t ? tableToRecords(t, url) : [];
    }
    return (groups.get(c.id) || []).map((el) => cardRecord(el, url, c.id, c.confidence));
  });

  if (!records.length && tables.length) {
    for (const table of tables) {
      if (table.rows.length >= 1) {
        const tableRecs = tableToRecords(table, url);
        if (tableRecs.length) {
          records = tableRecs;
          break;
        }
      }
    }
  }
  const jsonRecords: ExtractedRecord[] = [];
  const visit = (data: unknown, depth = 0) => {
    if (depth > 10 || !data || typeof data !== 'object') return;
    if (Array.isArray(data)) {
      data.slice(0, 1000).forEach((x) => visit(x, depth + 1));
      return;
    }
    const o = data as Record<string, unknown>;
    if (
      String(o['@type'] || '')
        .toLowerCase()
        .split(',')
        .includes('product')
    ) {
      const offers = Array.isArray(o.offers) ? o.offers[0] : o.offers;
      const offer = offers && typeof offers === 'object' ? (offers as Record<string, unknown>) : {};
      const raw: Record<string, unknown> = {
        name: o.name || '',
        product_code: o.sku || o.mpn || '',
        price: offer.price || '',
        currency: offer.priceCurrency || '',
        description: o.description || '',
        brand:
          typeof o.brand === 'object' && o.brand
            ? (o.brand as Record<string, unknown>).name
            : o.brand || '',
      };
      const detail = webUrl(String(o.url || url), url);
      const imgs = (Array.isArray(o.image) ? o.image : [o.image]).flatMap((i) => {
        const value =
          typeof i === 'string'
            ? i
            : i && typeof i === 'object'
              ? String((i as Record<string, unknown>).url || '')
              : '';
        const u = webUrl(value, url);
        return u ? [u] : [];
      });
      const fields = normalizeFields(raw);
      jsonRecords.push({
        id: recordId(url, 'json-ld', raw, detail),
        group: 'JSON-LD',
        raw,
        fields,
        sourceUrl: url,
        imageUrls: imgs,
        detailUrl: detail,
        confidence: 0.96,
        completeness: completeness(fields),
      });
    } else for (const v of Object.values(o)) visit(v, depth + 1);
  };
  structured.forEach((s) => visit(s));
  if (jsonRecords.length) {
    const hasDomCards = records.some((r) => r.group !== 'Full Page Text');
    if (!hasDomCards) {
      records = jsonRecords;
    } else {
      const byDetail = new Map(records.map((r) => [r.detailUrl || String(r.fields.name), r]));
      for (const record of jsonRecords) {
        const key = record.detailUrl || String(record.fields.name);
        const prev = byDetail.get(key);
        byDetail.set(
          key,
          prev
            ? {
                ...record,
                raw: { ...prev.raw, ...record.raw },
                fields: { ...prev.fields, ...record.fields },
                imageUrls: [...new Set([...prev.imageUrls, ...record.imageUrls])],
              }
            : record,
        );
      }
      records = [...byDetail.values()];
    }
  }
  if (!records.length && document.querySelector('h1')) {
    const el = document.querySelector('main,[role="main"],article') || document.body;
    if (el) records = [cardRecord(el, url, 'detail', 0.55)];
  }
  let profileId: string | undefined, profileValid: boolean | undefined;
  const profileResults: { id: string; valid: boolean; count: number }[] = [];
  const profiles = matchingProfiles(options.profiles || [], url);
  const explicitCandidateOverride = Boolean(
    (options.candidateId || options.candidateIds?.length) &&
      !options.profileId &&
      !options.profileIds?.length,
  );
  const chosenProfiles = explicitCandidateOverride
    ? []
    : options.profileIds?.length
      ? profiles.filter((p) => options.profileIds!.includes(p.id))
      : [
          profiles.find((p) => p.id === options.profileId) ||
            (!options.profileId ? profiles[0] : undefined),
        ].filter((p): p is Profile => !!p);
  const learned: ExtractedRecord[] = [];
  for (const current of chosenProfiles) {
    try {
      const result = applyProfile(document, url, current);
      profileResults.push({ id: current.id, valid: result.valid, count: result.records.length });
      if (result.valid) learned.push(...result.records);
      else
        warnings.push(
          `Profile ${current.name}: ${result.reason}. Generic detection remains available.`,
        );
    } catch (error) {
      profileResults.push({ id: current.id, valid: false, count: 0 });
      warnings.push(
        `Profile ${current.name}: invalid rules; generic detection used (${String(error)}).`,
      );
    }
  }
  const profile = chosenProfiles[0];
  if (profile) {
    profileId = profile.id;
    profileValid = profileResults.some((p) => p.valid);
    if (learned.length) records = learned;
  }
  records = [...new Map(records.map((r) => [r.id, r])).values()];
  const metadata: Record<string, string> = {};
  for (const meta of document.querySelectorAll('meta[name],meta[property]')) {
    const key = meta.getAttribute('name') || meta.getAttribute('property');
    if (key && !/token|csrf|auth|secret/i.test(key))
      metadata[key] = meta.getAttribute('content') || '';
  }
  const links = discoverLinks(document, url);
  const nextEl =
    document.querySelector<HTMLAnchorElement>('a[rel="next"],link[rel="next"]') ||
    [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find(
      (a) =>
        /^(next|بعدی|صفحه بعد|صفحه بعدی|›|»|→)$/i.test(a.textContent?.trim() || '') ||
        /next/i.test(a.getAttribute('aria-label') || ''),
    );
  const more = [...document.querySelectorAll<HTMLElement>('button,[role="button"]')].find(
    (e) =>
      !e.hidden &&
      !e.matches('[disabled],[aria-hidden="true"]') &&
      /^(load more|show more|بیشتر|نمایش بیشتر|بارگذاری بیشتر)$/i.test(e.textContent?.trim() || ''),
  );
  const status = (
    document.defaultView?.performance.getEntriesByType('navigation')[0] as
      (PerformanceNavigationTiming & { responseStatus?: number }) | undefined
  )?.responseStatus;
  const authWall =
    (!!document.querySelector('input[type="password"]') &&
      !records.some((r) => r.confidence >= 0.8)) ||
    (/access denied|captcha|verify you are human|دسترسی غیرمجاز|ورود به حساب/i.test(
      document.title,
    ) &&
      records.length === 0);
  if (visited >= 15000)
    warnings.push(
      'DOM analysis reached its 15,000 element budget. Use a narrower visual selector.',
    );
  if (text.length > 2_000_000) warnings.push('Text capture limited to 2 million characters.');
  const images = discoverImages(document, url, records, structured);
  if (profile && profileValid) {
    if (profile.pagination) {
      const el = resolveRule(document, profile.pagination)[0];
      const next = el?.getAttribute(profile.pagination.attribute || 'href');
      if (next && webUrl(next, url))
        links.unshift({
          url: webUrl(next, url)!,
          text: 'Profile next page',
          kind: 'pagination',
          parentUrl: url,
          depth: 1,
        });
    }
    if (profile.gallery) {
      for (const el of resolveRule(document, profile.gallery)) {
        const raw = el.getAttribute(profile.gallery.attribute || 'src');
        const src = raw ? webUrl(raw, url) : undefined;
        if (src && !images.some((i) => i.url === src))
          images.push({
            url: src,
            sources: ['profile-gallery'],
            width: 0,
            height: 0,
            role: 'product',
            confidence: 0.9,
            recordIds: records.map((r) => r.id),
            alternatives: [],
          });
      }
    }
  }
  const videos = discoverVideos(document, url);
  warnings.push(...videos.filter((v) => v.limitation).map((v) => v.limitation!));
  const semantic = analyzeSemantics(document, url, records, images);
  warnings.push(...semantic.warnings);
  return {
    semantic,
    videos,
    url,
    title: document.title,
    records,
    images,
    tables,
    links,
    candidates,
    structured,
    embedded,
    metadata,
    fingerprint: hashText(
      JSON.stringify(videos.map((v) => v.url)) +
        JSON.stringify(records.map((r) => r.fields)) +
        '|' +
        JSON.stringify(images.map((i) => i.url).sort()) +
        '|' +
        text.slice(0, 100000),
    ),
    adapter: platform?.id || 'Generic DOM',
    profileId,
    profileValid,
    profileResults,
    warnings,
    html: options.fullCapture ? sanitizeCapture(document) : undefined,
    text: text.slice(0, 2_000_000),
    status,
    authWall,
    next: nextEl ? webUrl(nextEl.getAttribute('href') || '', url) : undefined,
    loadMore: more ? cssPath(more) : undefined,
  };
}

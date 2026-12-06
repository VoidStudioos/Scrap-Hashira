import { describe, it, expect } from 'vitest';
import { detect } from '../../src/engines/detection';
import { extractTables } from '../../src/engines/detection/tables';
import { applyProfile, validateProfile, matchingProfiles } from '../../src/engines/learning';
import { selectionFor } from '../../src/engines/learning/selectors';
import { buildTree } from '../../src/engines/explorer';
import type { Profile } from '../../src/types';
const url = 'https://custom.test/catalog';
const profile: Profile = {
  id: 'p',
  name: 'Parts',
  origin: 'https://custom.test',
  patterns: ['https://custom.test/*'],
  pageType: 'list',
  record: { css: '.unit' },
  fields: { name: { css: 'h3' }, price: { css: '.price', transform: 'price' } },
  successes: 0,
  failures: 0,
  confidence: 0.5,
  updatedAt: 0,
  history: [],
};
const cards =
  '<main><div class="layout">' +
  [1, 2, 3]
    .map(
      (i) =>
        `<section class="unit"><a href="/p/${i}"><h3>قطعه ${i}</h3><img src="/${i}.png"/></a><b class="price">۸۵۰٬۰۰۰</b></section>`,
    )
    .join('') +
  '</div></main>';
describe('Generic multi-site engine', () => {
  it('finds unfamiliar repeated cards without a platform adapter', () => {
    document.body.innerHTML = cards;
    const d = detect(document, url);
    expect(d.adapter).toBe('Generic DOM');
    expect(d.records.length).toBe(3);
    expect(d.records[0]?.fields.price).toBe(850000);
    expect(d.images.length).toBe(3);
    expect(d.images.every((i) => i.recordIds.length)).toBe(true);
  });
  it('uses optional platform hints then falls back when stale', () => {
    document.body.innerHTML = '<div class="woocommerce">' + cards + '</div>';
    const d = detect(document, url);
    expect(d.adapter).toBe('WooCommerce');
    expect(d.records.length).toBe(3);
  });
  it('detects Iranian platforms (Isaco EPC, Digikala, Torob, IranianShop)', () => {
    document.body.innerHTML =
      '<div class="isaco-catalog"><div class="part-item"><h3>کویل 206</h3><img src="/c.png"/><span class="price">۱٬۲۰۰٬۰۰۰</span></div></div>';
    expect(detect(document, 'https://b2b.isaco.ir/epc').adapter).toBe('Isaco');

    document.body.innerHTML =
      '<div><a href="/product/dkp-12345/">DKP</a><div data-cro="product-card"><h3>شمع</h3><img src="/s.png"/></div></div>';
    expect(detect(document, 'https://www.digikala.com/search/').adapter).toBe('Digikala');

    document.body.innerHTML =
      '<div class="ProductCard_card"><h3>تسمه</h3><img src="/t.png"/><script src="https://cdn.torob.com/app.js"></script></div>';
    expect(detect(document, 'https://torob.com/browse/').adapter).toBe('Torob');

    document.body.innerHTML =
      '<div class="c-product-box"><h3>وایر شمع</h3><img src="/w.png"/><div class="c-price">۲۰۰٬۰۰۰</div></div>';
    expect(detect(document, 'https://yadakshop.test/products').adapter).toBe('IranianShop');
  });
  it('extracts and merges JSON-LD product metadata', () => {
    document.body.innerHTML =
      '<script type="application/ld+json">' +
      JSON.stringify({
        '@type': 'Product',
        name: 'لنت',
        sku: '۱۲۳',
        image: '/part.webp',
        offers: { price: '850000' },
      }) +
      '</script>';
    const d = detect(document, url);
    expect(d.records[0]?.fields.product_code).toBe('123');
    expect(d.images[0]?.url).toBe('https://custom.test/part.webp');
  });
  it('preserves uncertain images in preview', () => {
    document.body.innerHTML = '<img src="/mystery.avif">';
    expect(detect(document, url).images[0]?.role).toBe('unknown');
  });
  it('resolves nested tables and spanning headers independently', () => {
    document.body.innerHTML =
      '<table><tr><th rowspan="2">Code</th><th colspan="2">Stock</th></tr><tr><th>A</th><th>B</th></tr><tr><td rowspan="2">P1</td><td>1</td><td>2</td></tr><tr><td>3</td><td>4<table><tr><td>nested</td></tr></table></td></tr></table>';
    const [outer, inner] = extractTables(document, url);
    expect(outer?.headers).toEqual(['Code', 'Stock / A', 'Stock / B']);
    expect(outer?.rows).toEqual([
      ['P1', '1', '2'],
      ['P1', '3', '4'],
    ]);
    expect(inner?.rows).toEqual([['nested']]);
  });
  it('keeps discovery same-origin', () => {
    document.body.innerHTML = '<a href="/a">A</a><a href="https://evil.test/">External</a>';
    expect(detect(document, url).links.map((l) => l.url)).toEqual(['https://custom.test/a']);
  });
});
describe('Learning and visual corrections', () => {
  it('validates reusable rules and detects layout drift', () => {
    document.body.innerHTML = cards;
    expect(applyProfile(document, url, profile).valid).toBe(true);
    document.body.innerHTML = '<section>layout changed</section>';
    const d = detect(document, url, { profiles: [profile] });
    expect(d.profileValid).toBe(false);
    expect(d.warnings[0]).toContain('Generic');
  });
  it('falls back from CSS to semantic attribute and XPath', () => {
    document.body.innerHTML = '<main><b itemprop="name">Part</b></main>';
    const p = {
      ...profile,
      record: { css: 'main' },
      fields: { name: { css: '.stale', semantic: { attribute: 'itemprop', value: 'name' } } },
    };
    expect(applyProfile(document, url, p).records[0]?.fields.name).toBe('Part');
  });
  it('generates selectors from user selections', () => {
    document.body.innerHTML = cards;
    const selected = selectionFor(document.querySelector('.unit')!, url, 'record');
    expect(document.querySelectorAll(selected.repeated).length).toBe(3);
    expect(selected.xpath).toMatch(/^\/html/);
  });
  it('rejects imported cross-origin profile patterns', () => {
    expect(() => validateProfile({ ...profile, patterns: ['https://other.test/*'] })).toThrow();
    expect(matchingProfiles([profile], 'https://other.test/')).toEqual([]);
  });
  it('builds a bounded navigable tree', () => {
    const root = buildTree(
      [
        { url: url + '/a', parentUrl: url, text: 'A', depth: 1, kind: 'category' },
        { url: url + '/a/1', parentUrl: url + '/a', text: 'P1', depth: 2, kind: 'detail' },
      ],
      url,
    );
    expect(root.children[0]?.children[0]?.label).toBe('P1');
  });

  it('scrapes tabular data (like EPC parts) directly into structured records', () => {
    document.body.innerHTML = `
      <table class="parts-table">
        <caption>کاتالوگ قطعات</caption>
        <thead>
          <tr><th>ردیف</th><th>کد فنی</th><th>شرح قطعه</th><th>قیمت</th><th>موجودی</th></tr>
        </thead>
        <tbody>
          <tr><td>۱</td><td>09283401</td><td>لنت ترمز چرخ جلو پژو ۲۰۶ ایساکو</td><td>۸۵۰٬۰۰۰ تومان</td><td>موجود</td></tr>
          <tr><td>۲</td><td>09283402</td><td>دیسک چرخ سمند سورن</td><td>۱٬۲۰۰٬۰۰۰ تومان</td><td>ناموجود</td></tr>
        </tbody>
      </table>
    `;
    const d = detect(document, 'https://b2b.isaco.ir/epc');
    expect(d.records.length).toBe(2);
    expect(d.records[0]?.fields.product_code).toBe('09283401');
    expect(d.records[0]?.fields.name).toBe('لنت ترمز چرخ جلو پژو ۲۰۶ ایساکو');
    expect(d.records[0]?.fields.price).toBe(850000);
    expect(d.records[0]?.fields.car_model).toBe('پژو 206');
    expect(d.records[0]?.fields.brand).toBe('ایساکو (ISACO)');
    expect(d.records[0]?.fields.stock).toBe('in_stock');

    expect(d.records[1]?.fields.product_code).toBe('09283402');
    expect(d.records[1]?.fields.name).toBe('دیسک چرخ سمند سورن');
    expect(d.records[1]?.fields.price).toBe(1200000);
    expect(d.records[1]?.fields.car_model).toBe('سمند سورن');
    expect(d.records[1]?.fields.stock).toBe('out_of_stock');
  });

  it('cleans noisy card text and extracts descriptions', () => {
    document.body.innerHTML = `
      <main><div class="catalog">
        <div class="product-item">
          <a href="/p/123" class="part-link">
            <div class="part-name">لنت ترمز رانا</div>
            <p class="description">لنت باکیفیت استاندارد شرکتی صادراتی</p>
            <span class="price">۴۵۰,۰۰۰ تومان</span>
            <button class="btn">افزودن به سبد خرید</button>
          </a>
        </div>
        <div class="product-item">
          <a href="/p/124" class="part-link">
            <div class="part-name">شمع دنا</div>
            <p class="description">شمع سوزنی ایریدیوم پایه بلند</p>
            <span class="price">۲۵۰,۰۰۰ تومان</span>
            <button class="btn">افزودن به سبد خرید</button>
          </a>
        </div>
      </div></main>
    `;
    const d = detect(document, url);
    expect(d.records.length).toBe(2);
    expect(d.records[0]?.fields.name).toBe('لنت ترمز رانا');
    expect(d.records[0]?.fields.description).toBe('لنت باکیفیت استاندارد شرکتی صادراتی');
    expect(d.records[0]?.fields.price).toBe(450000);
    expect(d.records[0]?.fields.car_model).toBe('رانا');
  });

  it('captures full page text and allows full text scraping as a candidate record', () => {
    document.title = 'راهنمای تعمیرات گیربکس پژو ۲۰۶';
    document.body.innerHTML = `
      <article>
        <h1>راهنمای تعمیرات گیربکس پژو ۲۰۶</h1>
        <p>در این مقاله به بررسی عیب‌یابی و تعویض ماهک دنده می‌پردازیم.</p>
        <p>مرحله اول: باز کردن سینی زیر موتور و تخلیه واسکازین.</p>
      </article>
    `;
    const d = detect(document, 'https://isaco.ir/guide/206');
    expect(d.text).toContain('راهنمای تعمیرات گیربکس پژو ۲۰۶');
    expect(d.text).toContain('تخلیه واسکازین');
    expect(d.candidates.some((c) => c.id === 'g_full_page_text')).toBe(true);

    const fullPageDetect = detect(document, 'https://isaco.ir/guide/206', {
      candidateId: 'g_full_page_text',
    });
    expect(fullPageDetect.records.length).toBe(1);
    expect(fullPageDetect.records[0]?.fields.title).toBe('راهنمای تعمیرات گیربکس پژو ۲۰۶');
    expect(fullPageDetect.records[0]?.fields.content).toContain('تخلیه واسکازین');
    expect(Number(fullPageDetect.records[0]?.fields.word_count)).toBeGreaterThan(10);
  });

  it('extracts repeated cards and tables inside open Shadow DOM', () => {
    document.body.innerHTML = '<main><div id="host"></div></main>';
    const host = document.getElementById('host')!;
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <section class="shadow-list">
        <div class="shadow-item"><a href="/s/1"><h3>قطعه شدو ۱</h3></a><span class="price">۱۲۰٬۰۰۰ تومان</span></div>
        <div class="shadow-item"><a href="/s/2"><h3>قطعه شدو ۲</h3></a><span class="price">۲۴۰٬۰۰۰ تومان</span></div>
      </section>
    `;

    const d = detect(document, 'https://shadow.test/catalog');
    expect(d.records.some((r) => r.fields.name === 'قطعه شدو ۱')).toBe(true);
    expect(d.records.some((r) => r.fields.price === 240000)).toBe(true);
    expect(d.text).toContain('قطعه شدو ۱');

    const tableHost = document.createElement('div');
    document.body.appendChild(tableHost);
    const shadow2 = tableHost.attachShadow({ mode: 'open' });
    shadow2.innerHTML = `
      <table>
        <caption>جدول شدو</caption>
        <thead><tr><th>کد</th><th>شرح</th></tr></thead>
        <tbody><tr><td>SH10</td><td>لنت شدو</td></tr></tbody>
      </table>
    `;
    const d2 = detect(document, 'https://shadow.test/catalog');
    expect(d2.tables.some((t) => t.caption === 'جدول شدو' && t.rows[0]?.[0] === 'SH10')).toBe(true);
  });
});

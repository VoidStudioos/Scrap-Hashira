import { describe, it, expect } from 'vitest';
import {
  normalizeText,
  parsePrice,
  normalizeCode,
  parsePriceDetails,
  detectCarModel,
  detectBrand,
  detectStockStatus,
  normalizeFields,
} from '../../src/engines/normalization';
import {
  canonical,
  inScope,
  safeFilename,
  safeCell,
  validateConfig,
  sanitizeCapture,
  redact,
} from '../../src/security/policy';
import { robotsAllows, retryAfter } from '../../src/engines/crawler/policy';
import { sniffMime } from '../../src/engines/images/verify';
import { hashText } from '../../src/utils/core';
import { csv } from '../../src/exports/format';
import { srcsetCandidates } from '../../src/engines/images/discover';
import { matchingProfiles, BUILTIN_PRESETS } from '../../src/engines/learning';
describe('Normalization and export security', () => {
  it('preserves Persian while normalizing Arabic variants', () => {
    expect(normalizeText('  شركت يارا  ')).toBe('شرکت یارا');
    expect(normalizeCode('ab ۱۲٣')).toBe('AB123');
  });
  it.each([
    ['۸۵۰٬۰۰۰ تومان', 850000],
    ['€ 1.234,56', 1234.56],
    ['$1,234.56', 1234.56],
    ['۱۲٫۵', 12.5],
    ['1.000', 1000],
    ['۱۲۰ هزار تومان', 120000],
    ['۲٫۵ میلیون تومان', 2500000],
  ])('parses %s', (v, n) => expect(parsePrice(v)).toBe(n));

  it('parses Persian currency details and Rial/Toman conversions', () => {
    const toman = parsePriceDetails('۸۵۰٬۰۰۰ تومان');
    expect(toman.amount).toBe(850000);
    expect(toman.currency).toBe('IRT');
    expect(toman.price_toman).toBe(850000);
    expect(toman.price_irr).toBe(8500000);

    const rial = parsePriceDetails('۸٬۵۰۰٬۰۰۰ ریال');
    expect(rial.amount).toBe(8500000);
    expect(rial.currency).toBe('IRR');
    expect(rial.price_irr).toBe(8500000);
    expect(rial.price_toman).toBe(850000);

    const wordToman = parsePriceDetails('۱۲۵ هزار تومان');
    expect(wordToman.amount).toBe(125000);
    expect(wordToman.price_toman).toBe(125000);
  });

  it('detects Iranian car models and auto brands', () => {
    expect(detectCarModel('لنت ترمز جلو پژو 206 تیپ 5')).toBe('پژو 206');
    expect(detectCarModel('دیسک و صفحه دنا پلاس توربو')).toBe('دنا پلاس');
    expect(detectCarModel('شمع موتور سمند سورن')).toBe('سمند سورن');
    expect(detectCarModel('کمک فنر پراید 131 شرکتی')).toBe('پراید');
    expect(detectCarModel('تسمه دینام ال 90')).toBe('تندر 90 (ال 90)');

    expect(detectBrand('لنت جلو ایساکو شرکتی')).toBe('ایساکو (ISACO)');
    expect(detectBrand('دیسک کلاچ عظام')).toBe('عظام');
    expect(detectBrand('سنسور اکسیژن کروز')).toBe('کروز');

    expect(detectStockStatus('موجود در انبار')).toBe('in_stock');
    expect(detectStockStatus('ناموجود')).toBe('out_of_stock');
  });

  it('normalizes auto parts record fields', () => {
    const enriched = normalizeFields({
      name: 'لنت ترمز جلو پژو 206 ایساکو شرکتی',
      price: '۸۵۰ هزار تومان',
      sku: 'is-206-01',
      stock: 'موجود در انبار',
    });
    expect(enriched.price).toBe(850000);
    expect(enriched.currency).toBe('IRT');
    expect(enriched.price_toman).toBe(850000);
    expect(enriched.price_irr).toBe(8500000);
    expect(enriched.car_model).toBe('پژو 206');
    expect(enriched.brand).toBe('ایساکو (ISACO)');
    expect(enriched.stock).toBe('in_stock');
    expect(enriched.product_code).toBe('IS-206-01');
  });
  it('guards formulas including whitespace', () => {
    expect(safeCell(' \t=HYPERLINK("bad")')).toMatch(/^'/);
    expect(csv([{ نام: 'لنت', price: '=1+1' }])).toContain("'=1+1");
    expect(csv([{ a: 1 }]).charCodeAt(0)).toBe(0xfeff);
  });
  it('normalizes Windows filenames', () => {
    expect(safeFilename('../../CON')).not.toContain('/');
    expect(safeFilename('CON.txt')).toBe('file_CON.txt');
  });
  it('redacts secrets recursively', () =>
    expect(redact({ token: 'x', nested: { password: 'y', sku: 1 } })).toEqual({
      nested: { sku: 1 },
    }));
  it('captures inert HTML without passwords or scripts', () => {
    document.body.innerHTML =
      '<input type="password" value="sensitive"><img onerror="alert(1)"><script>evil()</script>';
    const result = sanitizeCapture(document);
    expect(result).not.toContain('sensitive');
    expect(result).not.toContain('onerror');
    expect(result).not.toContain('<script');
    expect(result).toContain("default-src 'none'");
  });
});
describe('Scope and scheduling policies', () => {
  it('canonicalizes only tracking data', () =>
    expect(canonical('/p?utm_source=x&b=2&a=1#x', 'https://s.test')).toBe(
      'https://s.test/p?a=1&b=2',
    ));
  it('never crosses an origin and follows explicit filters', () => {
    const c = validateConfig({ include: ['https://s.test/catalog/*'], exclude: ['*delete*'] });
    expect(inScope('https://s.test/catalog/1', 'https://s.test', c)).toBe(true);
    expect(inScope('https://other.test/catalog/1', 'https://s.test', c)).toBe(false);
    expect(inScope('https://s.test/catalog/delete', 'https://s.test', c)).toBe(false);
  });
  it('respects robot specificity and allow precedence', () => {
    const rules = 'User-agent: *\nDisallow: /private\nAllow: /private/public\n';
    expect(robotsAllows(rules, 'https://s.test/private/a')).toBe(false);
    expect(robotsAllows(rules, 'https://s.test/private/public/a')).toBe(true);
    expect(
      robotsAllows(
        'User-agent: HashiraScraper\nDisallow: /\nUser-agent: *\nAllow: /',
        'https://s.test/',
      ),
    ).toBe(false);
  });
  it('honors Retry-After and bounds settings', () => {
    expect(retryAfter('60')).toBe(60000);
    expect(validateConfig({ pageConcurrency: 900, delayMs: 0 }).pageConcurrency).toBe(3);
    expect(validateConfig({ delayMs: 0 }).delayMs).toBe(250);
    expect(validateConfig({ autoPages: 50 }).autoPages).toBe(20);
    expect(validateConfig({ autoPages: 0 }).autoPages).toBe(1);
    expect(validateConfig({ autoPages: -5 }).autoPages).toBe(1);
  });
  it('matches built-in Iranian site presets automatically', () => {
    expect(BUILTIN_PRESETS.length).toBeGreaterThanOrEqual(7);
    const digikala = matchingProfiles([], 'https://www.digikala.com/search/');
    expect(digikala.some((p) => p.id === 'preset_digikala')).toBe(true);

    const torob = matchingProfiles([], 'https://torob.com/search/?query=phone');
    expect(torob.some((p) => p.id === 'preset_torob')).toBe(true);

    const isaco = matchingProfiles([], 'https://b2b.isaco.ir/catalog/part-list');
    expect(isaco.some((p) => p.id === 'preset_isaco')).toBe(true);

    const divar = matchingProfiles([], 'https://divar.ir/s/tehran/car');
    expect(divar.some((p) => p.id === 'preset_divar')).toBe(true);

    const basalam = matchingProfiles([], 'https://basalam.com/explore');
    expect(basalam.some((p) => p.id === 'preset_basalam')).toBe(true);

    const emalls = matchingProfiles([], 'https://emalls.ir/products');
    expect(emalls.some((p) => p.id === 'preset_emalls')).toBe(true);

    const sheypoor = matchingProfiles([], 'https://www.sheypoor.com/tehran');
    expect(sheypoor.some((p) => p.id === 'preset_sheypoor')).toBe(true);
  });
  it('rejects HTML as an image', () => {
    expect(sniffMime(new TextEncoder().encode('<html>login</html>'), 'image/png')).toBeUndefined();
    expect(sniffMime(new TextEncoder().encode('GIF89a...'))).toBe('image/gif');
  });
  it('orders only advertised resolution candidates', () =>
    expect(srcsetCandidates('/s.jpg 100w, /l.webp 1200w')[0]?.url).toBe('/l.webp'));
});

it('uses SHA-256 for durable text identifiers', () => {
  expect(hashText('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

import { describe, it, expect } from 'vitest';
import { parseCustomHeaders } from '../../src/utils/headers';
import { sqlExport } from '../../src/exports/sql';
import {
  extractSpreadsheetId,
  recordsToSheetMatrix,
  toGoogleSheetsTSV,
} from '../../src/exports/sheets';
import { analyzeWithLocalAI } from '../../src/engines/ai';
import { detect } from '../../src/engines/detection';
import { matchingProfiles } from '../../src/engines/learning';
import type { Detection, Profile } from '../../src/types';

describe('Custom headers parser', () => {
  it('parses safe headers and blocks browser-forbidden and injected headers', () => {
    const raw = [
      'Accept-Language: fa-IR,fa;q=0.9',
      'X-Custom-Key: hashira-123',
      'Authorization: Bearer abc',
      'User-Agent: SpoofedBot',
      'Cookie: session=evil',
      'Host: evil.com',
      'Sec-Fetch-Site: none',
      'Invalid Header Name: bad',
      'BadValue: ok\rInjected: yes',
    ].join('\n');
    const parsed = parseCustomHeaders(raw);
    expect(parsed).toEqual({
      'Accept-Language': 'fa-IR,fa;q=0.9',
      'X-Custom-Key': 'hashira-123',
      Authorization: 'Bearer abc',
    });
  });
});

describe('SQL exporter', () => {
  it('generates CREATE TABLE and escaped INSERT statements with inferred types', () => {
    const sql = sqlExport(
      [
        { name: "لنت 'اصلی' پژو", price: 850000, in_stock: true, weight: 1.25 },
        { name: 'شمع دنا', price: 250000, in_stock: false, weight: null },
      ],
      { tableName: 'ایساکو قطعات 206!' },
    );
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "ایساکو_قطعات_206"');
    expect(sql).toContain('"price" INTEGER');
    expect(sql).toContain('"weight" REAL');
    expect(sql).toContain('"in_stock" BOOLEAN');
    expect(sql).toContain("'لنت ''اصلی'' پژو'");
    expect(sql).toContain('TRUE');
    expect(sql).toContain('NULL');
  });

  it('handles empty datasets safely', () => {
    const sql = sqlExport([]);
    expect(sql).toContain('-- Rows: 0');
    expect(sql).not.toContain('INSERT INTO');
  });
});

describe('Google Sheets integration helpers', () => {
  it('extracts spreadsheet IDs from full URLs and bare IDs', () => {
    expect(
      extractSpreadsheetId('https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs/edit#gid=0'),
    ).toBe('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs');
    expect(extractSpreadsheetId('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs')).toBe(
      '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs',
    );
    expect(extractSpreadsheetId('short')).toBe('');
  });

  it('neutralizes formula injection and formats clean TSV', () => {
    const rows = [
      { name: '=CMD("calc")', price: '100\t000\nتومان' },
      { name: 'دیسک چرخ', price: '950000' },
    ];
    const matrix = recordsToSheetMatrix(rows);
    expect(matrix[0]).toEqual(['name', 'price']);
    expect(matrix[1]?.[0]).toBe('\'=CMD("calc")');
    expect(matrix[1]?.[1]).toBe('100 000 تومان');
    const tsv = toGoogleSheetsTSV(rows);
    expect(tsv.split('\n')).toHaveLength(3);
  });
});

describe('AI categorization and summarization engine', () => {
  it('categorizes records and computes price statistics offline', () => {
    const mockDetection = {
      url: 'https://b2b.isaco.ir/parts',
      title: 'قطعات یدکی خودرو',
      adapter: 'Isaco',
      records: [
        {
          id: 'r1',
          group: 'parts',
          raw: {},
          fields: { name: 'لنت ترمز جلو پژو ۲۰۶', price: 850000, brand: 'ایساکو', stock: 'in_stock' },
          sourceUrl: 'https://b2b.isaco.ir/p/1',
          imageUrls: [],
          confidence: 0.9,
          completeness: 100,
        },
        {
          id: 'r2',
          group: 'parts',
          raw: {},
          fields: { name: 'فیلتر روغن دنا پلاس', price: 150000, brand: 'ایساکو', stock: 'out_of_stock' },
          sourceUrl: 'https://b2b.isaco.ir/p/2',
          imageUrls: [],
          confidence: 0.9,
          completeness: 100,
        },
        {
          id: 'r3',
          group: 'parts',
          raw: {},
          fields: { name: 'دیسک چرخ جلو سمند', price: 1400000, brand: 'عظام', stock: 'in_stock' },
          sourceUrl: 'https://b2b.isaco.ir/p/3',
          imageUrls: [],
          confidence: 0.9,
          completeness: 100,
        },
      ],
      images: [],
      tables: [],
      links: [],
      candidates: [],
      structured: [],
      embedded: [],
      metadata: {},
      fingerprint: 'fp1',
      warnings: [],
      authWall: false,
      text: '',
    } as Detection;

    const fa = analyzeWithLocalAI(mockDetection, 'fa');
    expect(fa.provider).toBe('local');
    expect(fa.recordCategories.r1).toBe('سیستم ترمز و لنت');
    expect(fa.recordCategories.r2).toBe('قطعات موتوری و مصرفی');
    expect(fa.recordCategories.r3).toBe('سیستم ترمز و لنت');
    expect(fa.categories[0]).toEqual({ name: 'سیستم ترمز و لنت', count: 2 });
    expect(fa.highlights.some((h) => h.includes('ایساکو'))).toBe(true);
    expect(fa.summary).toContain('سیستم ترمز و لنت');

    const en = analyzeWithLocalAI(mockDetection, 'en');
    expect(en.recordCategories.r1).toBe('Brakes & Pads');
    expect(en.summary).toContain('Brakes & Pads');
  });
});

describe('Preset precedence and candidate override behavior', () => {
  it('prioritizes user custom profiles above built-in presets and honors explicit candidateId', () => {
    const userProfile: Profile = {
      id: 'user_dkp',
      name: 'User Custom Digikala',
      origin: 'https://www.digikala.com',
      patterns: ['https://www.digikala.com/*'],
      pageType: 'list',
      record: { css: '.custom-card' },
      fields: { name: { css: 'h4', transform: 'text' } },
      successes: 0,
      failures: 0,
      confidence: 0.5,
      updatedAt: 100,
      history: [],
    };
    const matches = matchingProfiles([userProfile], 'https://www.digikala.com/search/');
    expect(matches[0]?.id).toBe('user_dkp');

    document.title = 'مقاله راهنما';
    document.body.innerHTML = `
      <main>
        <article><a href="/product/dkp-100"><h3>محصول تستی ۱</h3></a><span class="price">۵۰۰,۰۰۰ تومان</span></article>
        <article><a href="/product/dkp-101"><h3>محصول تستی ۲</h3></a><span class="price">۶۰۰,۰۰۰ تومان</span></article>
        <p>متن بلند راهنمای خرید کالا برای تست استخراج کامل متن صفحه روی دیجی‌کالا.</p>
      </main>
    `;
    const fullText = detect(document, 'https://www.digikala.com/product/dkp-100', {
      candidateId: 'g_full_page_text',
    });
    expect(fullText.records).toHaveLength(1);
    expect(fullText.records[0]?.group).toBe('Full Page Text');
  });
});

import { hashText } from '../../utils/core';

export function decodeHtmlEntities(value: string): string {
  if (!value || !value.includes('&')) return value;
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&zwnj;/gi, '\u200c')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&laquo;/gi, '«')
    .replace(/&raquo;/gi, '»')
    .replace(/&ndash;/gi, '–')
    .replace(/&mdash;/gi, '—')
    .replace(/&#(\d+);/g, (_m, d) => {
      const code = Number(d);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

export const normalizeText = (value: string, preserveLines = false) => {
  const base = decodeHtmlEntities(value)
    .replace(/[يی]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[\u200B\u200D\u200E\u200F\uFEFF]/g, '')
    .replace(/\u200c{2,}/g, '\u200c')
    .replace(/\s\u200c|\u200c\s/g, ' ');
  if (preserveLines) {
    return base
      .split(/\r?\n/)
      .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n');
  }
  return base.replace(/\s+/g, ' ').trim();
};

export function latinDigits(value: string) {
  return value.replace(/[۰-۹٠-٩]/g, (c) => String(c.charCodeAt(0) - (c >= '۰' ? 1776 : 1632)));
}

export function parsePrice(value: string): number | undefined {
  const norm = normalizeText(value);
  let text = latinDigits(norm).replace(/٬/g, ',').replace(/٫/g, '.');
  const match = text.match(/-?\d[\d\s,.]*/);
  if (!match) return;
  text = match[0].trim().replace(/\s/g, '');
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(text)) text = text.replace(/[.,]/g, '');
  else if (text.includes(',') && text.includes('.')) {
    text =
      text.lastIndexOf(',') > text.lastIndexOf('.')
        ? text.replace(/\./g, '').replace(',', '.')
        : text.replace(/,/g, '');
  } else if (/,\d{1,2}$/.test(text)) text = text.replace(',', '.');
  else text = text.replace(/,/g, '');
  let number = Number(text);
  if (!Number.isFinite(number)) return undefined;

  if (/\bمیلیون\b|میلیون/.test(norm)) {
    number = Math.round(number * 1_000_000);
  } else if (/\bهزار\b|هزار/.test(norm)) {
    number = Math.round(number * 1_000);
  }
  return number;
}

export interface PriceDetails {
  raw: string;
  amount?: number;
  currency?: string;
  price_toman?: number;
  price_irr?: number;
}

export function parsePriceDetails(value: string): PriceDetails {
  const norm = normalizeText(value);
  const amount = parsePrice(norm);
  const lower = norm.toLowerCase();
  let currency: string | undefined;
  let price_toman: number | undefined;
  let price_irr: number | undefined;

  if (/تومان|تومن|irt|toman/i.test(lower)) {
    currency = 'IRT';
    if (amount !== undefined) {
      price_toman = amount;
      price_irr = amount * 10;
    }
  } else if (/ریال|irr|rial/i.test(lower)) {
    currency = 'IRR';
    if (amount !== undefined) {
      price_irr = amount;
      price_toman = Math.round(amount / 10);
    }
  } else if (/\$|usd/i.test(lower)) {
    currency = 'USD';
  } else if (/€|eur/i.test(lower)) {
    currency = 'EUR';
  } else if (/£|gbp/i.test(lower)) {
    currency = 'GBP';
  }

  return {
    raw: value,
    amount,
    currency,
    price_toman,
    price_irr,
  };
}

const ub = (pattern: string) =>
  new RegExp(
    `(?:^|[^a-zA-Z0-9\u0600-\u06FF])(?:${pattern})(?=[^a-zA-Z0-9\u0600-\u06FF]|$)`,
    'i',
  );

export const IRANIAN_CAR_MODELS: { name: string; pattern: RegExp }[] = [
  { name: 'پژو 2008', pattern: ub('پژو\\s*2008|پژو\\s*۲۰۰۸|2008|۲۰۰۸') },
  { name: 'پژو 207', pattern: ub('پژو\\s*207|پژو\\s*۲۰۷|207|۲۰۷') },
  { name: 'پژو 206', pattern: ub('پژو\\s*206|پژو\\s*۲۰۶|206|۲۰۶') },
  { name: 'پژو 405', pattern: ub('پژو\\s*405|پژو\\s*۴۰۵|405|۴۰۵') },
  { name: 'پژو پارس', pattern: ub('پژو\\s*پارس|پرشیا|پارس') },
  { name: 'پژو روآ / RD', pattern: ub('روآ|آردی|RD|پژو\\s*RD') },
  { name: 'دنا پلاس', pattern: ub('دنا\\s*پلاس\\s*توربو|دنا\\s*پلاس') },
  { name: 'دنا', pattern: ub('دنا|dena') },
  { name: 'سمند سورن', pattern: ub('سورن\\s*پلاس|سورن|سمند\\s*سورن') },
  { name: 'سمند', pattern: ub('سمند\\s*LX|سمند\\s*ال\\s*ایکس|سمند|samand') },
  { name: 'تارا', pattern: ub('تارا|tara') },
  { name: 'رانا پلاس', pattern: ub('رانا\\s*پلاس') },
  { name: 'رانا', pattern: ub('رانا|runna') },
  { name: 'پیکان', pattern: ub('پیکان|وانت\\s*پیکان|paykan') },
  { name: 'آریسان', pattern: ub('آریسان|وانت\\s*آریسان|arisan') },
  {
    name: 'تندر 90 (ال 90)',
    pattern: ub('ال\\s*90|ال\\s*۹۰|تندر\\s*90|تندر\\s*۹۰|l90|logan|لوگان'),
  },
  { name: 'رنو ساندرو', pattern: ub('ساندرو\\s*استپ\\s*وی|ساندرو|sandero|stepway') },
  { name: 'رنو مگان', pattern: ub('مگان|megan|megane') },
  {
    name: 'پراید',
    pattern: ub('پراید\\s*(?:111|131|132|141|151|۱۱۱|۱۳۱|۱۳۲|۱۴۱|۱۵۱)?|pride'),
  },
  { name: 'تیبا', pattern: ub('تیبا\\s*(?:1|2|یک|دو|۱|۲)?|tiba') },
  { name: 'ساینا', pattern: ub('ساینا\\s*(?:s|اس|پلاس)?|saina') },
  { name: 'کوییک', pattern: ub('کوییک\\s*(?:r|s|آر|اس|پلاس)?|کوئیک|quick|quik') },
  { name: 'شاهین', pattern: ub('شاهین\\s*(?:g|جی|پلاس)?|shahin') },
  { name: 'آریا', pattern: ub('آریا|شاهین\\s*آریا') },
  { name: 'سیتروئن زانتیا', pattern: ub('زانتیا|xantia') },
  { name: 'نیسان ماکسیما', pattern: ub('ماکسیما|maxima') },
  { name: 'کیا سراتو', pattern: ub('سراتو|cerato') },
  { name: 'برلیانس', pattern: ub('برلیانس|brilliance|h330|h320|h230|h220') },
  { name: 'چانگان', pattern: ub('چانگان|changan|cs35') },
  { name: 'هایما', pattern: ub('هایما|haima|s7|s5|8s') },
  { name: 'جک (JAC)', pattern: ub('جک\\s*(?:s5|j5|s3|j4)|jac') },
  { name: 'ام وی ام (MVM)', pattern: ub('ام\\s*وی\\s*ام|mvm|x22|x33|315|530|110') },
  { name: 'فونیکس / تیگو', pattern: ub('فونیکس|fownix|تیگو|tiggo|آریزو|arrizo') },
  { name: 'دیگنیتی', pattern: ub('دیگنیتی|dignity') },
  { name: 'فیدلیتی', pattern: ub('فیدلیتی|fidelity') },
  { name: 'کی ام سی (KMC)', pattern: ub('کی\\s*ام\\s*سی|kmc|t8|j7') },
];

export function detectCarModel(text: string): string | undefined {
  if (!text) return undefined;
  const normalized = normalizeText(text);
  for (const model of IRANIAN_CAR_MODELS) {
    if (model.pattern.test(normalized)) {
      return model.name;
    }
  }
  return undefined;
}

export const IRANIAN_AUTO_BRANDS: { name: string; pattern: RegExp }[] = [
  { name: 'ایساکو (ISACO)', pattern: ub('ایساکو|isaco|ایساکو\\s*شرکتی') },
  { name: 'سایپا یدک', pattern: ub('سایپا\\s*یدک|سایپایدک|saipa\\s*yadak') },
  { name: 'ایران خودرو', pattern: ub('ایران\\s*خودرو|ikco') },
  { name: 'عظام', pattern: ub('عظام|ezam') },
  { name: 'کروز', pattern: ub('کروز|crouse') },
  { name: 'دینا پارت', pattern: ub('دینا\\s*پارت|dinapart') },
  { name: 'امیرنیا', pattern: ub('امیرنیا|amirnia') },
  { name: 'جی آی اس پی (GISP)', pattern: ub('gisp|جی\\s*آی\\s*اس\\s*پی') },
  { name: 'شجاع پارت', pattern: ub('شجاع\\s*پارت') },
  { name: 'بوش (Bosch)', pattern: ub('بوش|bosch') },
  { name: 'والئو (Valeo)', pattern: ub('والئو|valeo') },
];

export function detectBrand(text: string): string | undefined {
  if (!text) return undefined;
  const normalized = normalizeText(text);
  for (const b of IRANIAN_AUTO_BRANDS) {
    if (b.pattern.test(normalized)) {
      return b.name;
    }
  }
  return undefined;
}

export function detectStockStatus(text: string): 'in_stock' | 'out_of_stock' | undefined {
  if (!text) return undefined;
  const normalized = normalizeText(text).toLowerCase();
  if (/ناموجود|عدم\s*موجودی|تمام\s*شد|اتمام\s*موجودی|تماس\s*بگیرید|توقف\s*تولید|out\s*of\s*stock/i.test(normalized)) {
    return 'out_of_stock';
  }
  if (/موجود|در\s*انبار|آماده\s*ارسال|in\s*stock/i.test(normalized)) {
    return 'in_stock';
  }
  return undefined;
}

export const normalizeCode = (v: string) =>
  latinDigits(normalizeText(v)).replace(/\s+/g, '').toUpperCase();

export function normalizeFields(raw: Record<string, unknown>) {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') {
      result[key] = value;
      continue;
    }
    const multiline = /^(description|desc|توضیحات|شرح|شرح قطعه|شرح کالا|content|متن|body|text)$/i.test(
      key,
    );
    const text = normalizeText(value, multiline);
    if (/^(price|قیمت|مبلغ|هزینه)$/i.test(key)) {
      const details = parsePriceDetails(text);
      result[key] = details.amount ?? text;
      if (details.currency && !raw.currency) {
        result.currency = details.currency;
      }
      if (details.price_toman !== undefined && raw.price_toman === undefined) {
        result.price_toman = details.price_toman;
      }
      if (details.price_irr !== undefined && raw.price_irr === undefined) {
        result.price_irr = details.price_irr;
      }
    } else if (
      /^(product_code|sku|کد|کد کالا|کد فنی|شناسه کالا|شماره فنی|part_number|technical_code)$/i.test(key)
    ) {
      result[key] = normalizeCode(text);
      if (!result.product_code) {
        result.product_code = normalizeCode(text);
      }
    } else if (/^(stock|موجودی|وضعیت موجودی|stock_status)$/i.test(key)) {
      const stockVal = detectStockStatus(text) ?? text;
      result[key] = stockVal;
      if (!result.stock) result.stock = stockVal;
      if (!result.stock_status && (stockVal === 'in_stock' || stockVal === 'out_of_stock')) {
        result.stock_status = stockVal;
      }
    } else if (/^(quantity|qty|تعداد|مقدار|واحد)$/i.test(key)) {
      const num = Number(latinDigits(text).replace(/[^\d.-]/g, ''));
      result[key] = Number.isFinite(num) ? num : text;
    } else if (/^(description|desc|توضیحات|شرح|شرح قطعه|شرح کالا)$/i.test(key)) {
      result[key] = text;
      if (!result.description) result.description = text;
    } else if (/^(content|متن|body|text)$/i.test(key)) {
      result[key] = text;
      if (!result.content) result.content = text;
    } else {
      result[key] = text;
    }
  }

  const nameStr = typeof raw.name === 'string' ? raw.name : '';
  if (nameStr) {
    if (!result.car_model) {
      const car = detectCarModel(nameStr);
      if (car) result.car_model = car;
    }
    if (!result.brand) {
      const brand = detectBrand(nameStr);
      if (brand) result.brand = brand;
    }
    if (!result.stock_status) {
      const stock = detectStockStatus(nameStr);
      if (stock) result.stock_status = stock;
    }
  }

  if (raw.specifications && typeof raw.specifications === 'object') {
    const specs = raw.specifications as Record<string, string>;
    for (const [k, v] of Object.entries(specs)) {
      if (!result.car_model && /خودرو|مدل|ماشین|car|vehicle/i.test(k)) {
        result.car_model = detectCarModel(v) || v;
      }
      if (!result.brand && /برند|سازنده|شرکت|brand|manufacturer/i.test(k)) {
        result.brand = detectBrand(v) || v;
      }
      if (!result.product_code && /کد|فنی|شناسه|part|code|sku/i.test(k)) {
        result.product_code = normalizeCode(v);
      }
    }
  }

  return result;
}

export function recordId(
  source: string,
  group: string,
  raw: Record<string, unknown>,
  detail?: string,
) {
  return `r_${hashText(detail ? `${detail}|${raw.product_code || raw.sku || ''}|${raw.name || ''}` : `${source}|${group}|${JSON.stringify(raw)}`)}`;
}

export function completeness(fields: Record<string, unknown>): number {
  const list = Object.values(fields);
  return list.length
    ? Math.round(
        (100 *
          list.filter((v) => v !== '' && v != null && (!Array.isArray(v) || v.length)).length) /
          list.length,
      )
    : 0;
}

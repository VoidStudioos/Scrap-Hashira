import type { AIAnalysisResult, Detection, ExtractedRecord, Settings } from '../../types';
import { normalizeText, parsePrice } from '../normalization';
import { redact, webUrl } from '../../security/policy';

interface CategoryRule {
  labelFa: string;
  labelEn: string;
  pattern: RegExp;
}

const DOMAIN_CATEGORIES: CategoryRule[] = [
  {
    labelFa: 'سیستم ترمز و لنت',
    labelEn: 'Brakes & Pads',
    pattern: /لنت|دیسک\s*چرخ|کالیپر|بوستر|ترمز|پمپ\s*ترمز|brake|pad|caliper|rotor/i,
  },
  {
    labelFa: 'قطعات موتوری و مصرفی',
    labelEn: 'Engine & Consumables',
    pattern:
      /فیلتر|شمع|تسمه|واشر|پیستون|سوپاپ|واترپمپ|اویل\s*پمپ|رادیاتور|هواکش|پمپ\s*بنزین|انژکتور|کاتالیست|filter|spark\s*plug|belt|gasket|engine/i,
  },
  {
    labelFa: 'جلوبندی و تعلیق',
    labelEn: 'Suspension & Steering',
    pattern:
      /کمک\s*فنر|طبق|سیبک|میل\s*موجگیر|بلبرینگ|جعبه\s*فرمان|اکسل|توپی|پلوس|suspension|shock|bearing|axle|steering/i,
  },
  {
    labelFa: 'گیربکس و انتقال قدرت',
    labelEn: 'Transmission & Clutch',
    pattern: /دیسک\s*و\s*صفحه|کلاچ|گیربکس|دنده|ماهک|فلایویل|clutch|gearbox|transmission/i,
  },
  {
    labelFa: 'برق، سنسور و روشنایی',
    labelEn: 'Electrical & Lighting',
    pattern:
      /باتری|دینام|استارت|کوئل|سنسور|چراغ|مه\s*شکن|چراغ\s*جلو|چراغ\s*عقب|لامپ|رله|فیوز|ایسیو|ecu|sensor|battery|alternator|lamp/i,
  },
  {
    labelFa: 'بدنه، آینه و تزئینات',
    labelEn: 'Body & Exterior',
    pattern:
      /سپر|گلگیر|کاپوت|درب|آینه|جلوپنجره|شیشه|دستگیره|نوار|برف\s*پاک\s*کن|bumper|fender|mirror|hood|grille/i,
  },
  {
    labelFa: 'روغن، مایعات و روانکار',
    labelEn: 'Oils & Fluids',
    pattern: /روغن|واسکازین|ضدیخ|گریس|مایع|oil|lubricant|coolant|antifreeze/i,
  },
  {
    labelFa: 'موبایل، لپ‌تاپ و دیجیتال',
    labelEn: 'Digital & Electronics',
    pattern:
      /گوشی|موبایل|لپ\s*تاپ|تبلت|هدفون|هندزفری|ساعت\s*هوشمند|شارژر|پاوربانک|کیبورد|ماوس|مانیتور|دوربین|cpu|gpu|ssd|ram|laptop|phone|tablet|headphone/i,
  },
  {
    labelFa: 'لوازم خانگی و آشپزخانه',
    labelEn: 'Home & Appliances',
    pattern:
      /یخچال|لباسشویی|ظرفشویی|جاروبرقی|تلویزیون|مایکروویو|چای\s*ساز|قهوه\s*ساز|کولر|بخاری|مبل|فرش|appliance|tv|refrigerator|washer/i,
  },
  {
    labelFa: 'پوشاک، کیف و زیبایی',
    labelEn: 'Fashion & Beauty',
    pattern:
      /کفش|کتونی|لباس|پیراهن|شلوار|مانتو|کیف|عطر|ادکلن|کرم|شامپو|ساعت\s*مچی|shoe|shirt|dress|bag|perfume/i,
  },
  {
    labelFa: 'املاک و خودرو',
    labelEn: 'Real Estate & Vehicles',
    pattern:
      /آپارتمان|خانه|ویلا|زمین|رهن|اجاره|فروش\s*ملک|متر|سند|خودرو|سواری|وانت|موتورسیکلت|کارکرد|کیلومتر|apartment|villa|rent|mortgage/i,
  },
  {
    labelFa: 'مقاله و محتوای متنی',
    labelEn: 'Articles & Text Content',
    pattern: /راهنما|مقاله|آموزش|بررسی|خبر|گزارش|نقد|توضیح|guide|article|review|news/i,
  },
];

function recordTextSample(r: ExtractedRecord): string {
  const f = r.fields;
  return normalizeText(
    [
      f.name,
      f.title,
      f.description,
      f.brand,
      f.car_model,
      r.group === 'Full Page Text' ? String(f.content || '').slice(0, 400) : '',
    ]
      .filter((v) => typeof v === 'string' && v.trim())
      .join(' '),
  );
}

function classifySingleRecord(r: ExtractedRecord, lang: 'en' | 'fa'): string {
  if (r.group === 'Full Page Text') {
    return lang === 'fa' ? 'متن کامل مقاله / صفحه' : 'Full Page Article / Text';
  }
  const text = recordTextSample(r);
  for (const rule of DOMAIN_CATEGORIES) {
    if (rule.pattern.test(text)) {
      return lang === 'fa' ? rule.labelFa : rule.labelEn;
    }
  }
  if (typeof r.fields.car_model === 'string' && r.fields.car_model) {
    return lang === 'fa' ? `قطعات ${r.fields.car_model}` : `${r.fields.car_model} Parts`;
  }
  if (typeof r.fields.brand === 'string' && r.fields.brand) {
    return String(r.fields.brand);
  }
  return lang === 'fa' ? 'سایر موارد' : 'General Items';
}

function extractNumericPrice(r: ExtractedRecord): number | undefined {
  const raw = r.fields.price_toman ?? r.fields.price;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw === 'string') return parsePrice(raw);
  return undefined;
}

function summarizeTextSentences(text: string, maxSentences = 3): string {
  if (!text.trim()) return '';
  const sentences = text
    .split(/(?<=[.!؟\n])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 320);
  const picked: string[] = [];
  for (const s of sentences) {
    if (picked.includes(s)) continue;
    picked.push(s);
    if (picked.length >= maxSentences) break;
  }
  return picked.join(' — ');
}

/**
 * Performs fast 100%-offline categorization and statistical + extractive summarization
 * on any Detection payload without requiring an external LLM API key.
 */
export function analyzeWithLocalAI(
  data: Detection,
  lang: 'en' | 'fa' = 'fa',
): AIAnalysisResult {
  const recordCategories: Record<string, string> = {};
  const counts = new Map<string, number>();
  const prices: number[] = [];
  const brandCounts = new Map<string, number>();
  const carCounts = new Map<string, number>();
  let inStockCount = 0;
  let outStockCount = 0;

  for (const r of data.records) {
    const cat = classifySingleRecord(r, lang);
    recordCategories[r.id] = cat;
    counts.set(cat, (counts.get(cat) || 0) + 1);

    const price = extractNumericPrice(r);
    if (price !== undefined) prices.push(price);

    if (typeof r.fields.brand === 'string' && r.fields.brand) {
      brandCounts.set(r.fields.brand, (brandCounts.get(r.fields.brand) || 0) + 1);
    }
    if (typeof r.fields.car_model === 'string' && r.fields.car_model) {
      carCounts.set(r.fields.car_model, (carCounts.get(r.fields.car_model) || 0) + 1);
    }
    const stock = r.fields.stock_status ?? r.fields.stock;
    if (stock === 'in_stock') inStockCount++;
    else if (stock === 'out_of_stock') outStockCount++;
  }

  const categories = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));

  const fmt = (n: number) => n.toLocaleString(lang === 'fa' ? 'fa-IR' : 'en-US');
  const highlights: string[] = [];

  if (data.records.length) {
    highlights.push(
      lang === 'fa'
        ? `${fmt(data.records.length)} رکورد در ${fmt(categories.length)} دسته شناسایی شد.`
        : `${fmt(data.records.length)} records classified across ${fmt(categories.length)} categories.`,
    );
  }
  if (prices.length) {
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
    highlights.push(
      lang === 'fa'
        ? `بازه قیمت: از ${fmt(min)} تا ${fmt(max)} (میانگین ${fmt(avg)})`
        : `Price range: ${fmt(min)} – ${fmt(max)} (avg ${fmt(avg)})`,
    );
  }
  if (brandCounts.size) {
    const topBrands = [...brandCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([b, c]) => `${b} (${fmt(c)})`)
      .join('، ');
    highlights.push(lang === 'fa' ? `برندهای غالب: ${topBrands}` : `Top brands: ${topBrands}`);
  }
  if (carCounts.size) {
    const topCars = [...carCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([m, c]) => `${m} (${fmt(c)})`)
      .join('، ');
    highlights.push(
      lang === 'fa' ? `خودروهای پرتکرار: ${topCars}` : `Top vehicle models: ${topCars}`,
    );
  }
  if (inStockCount + outStockCount > 0) {
    highlights.push(
      lang === 'fa'
        ? `وضعیت موجودی: ${fmt(inStockCount)} موجود، ${fmt(outStockCount)} ناموجود`
        : `Availability: ${fmt(inStockCount)} in stock, ${fmt(outStockCount)} out of stock`,
    );
  }

  const textExcerpt = summarizeTextSentences(data.text || '', 2);
  let summary = '';
  if (data.records.length > 0 && !(data.records.length === 1 && data.records[0]?.group === 'Full Page Text')) {
    const topCat = categories[0];
    summary =
      lang === 'fa'
        ? `تحلیل هوشمند صفحه «${data.title || data.url}» نشان می‌دهد ${fmt(data.records.length)} مورد استخراج شده که بیشترین فراوانی مربوط به دسته «${topCat?.name || '-'}» (${fmt(topCat?.count || 0)} مورد) است.`
        : `Smart analysis of "${data.title || data.url}" categorized ${fmt(data.records.length)} records, led by "${topCat?.name || '-'}" (${fmt(topCat?.count || 0)} items).`;
    if (prices.length) {
      const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
      summary +=
        lang === 'fa'
          ? ` میانگین قیمت برآوردی ${fmt(avg)} واحد است.`
          : ` Average numeric price is ${fmt(avg)}.`;
    }
  } else if (textExcerpt) {
    summary = textExcerpt;
  } else {
    summary =
      lang === 'fa'
        ? `اطلاعات ساختاری صفحه «${data.title || data.url}» شامل ${fmt(data.tables.length)} جدول و ${fmt(data.images.length)} تصویر بررسی شد.`
        : `Analyzed "${data.title || data.url}": ${fmt(data.tables.length)} table(s) and ${fmt(data.images.length)} image candidate(s).`;
  }

  return {
    provider: 'local',
    model: 'Hashira Offline Classifier',
    summary,
    categories,
    highlights,
    recordCategories,
    generatedAt: Date.now(),
  };
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI response did not contain a valid JSON object');
  }
  return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
}

/**
 * Runs AI categorization & summarization using either the offline local engine
 * or a user-configured external Gemini / OpenAI-compatible API endpoint.
 */
export async function analyzeWithAI(
  data: Detection,
  settings: Settings,
): Promise<AIAnalysisResult> {
  const lang = settings.language === 'fa' ? 'fa' : 'en';
  const provider = settings.aiProvider || 'local';
  if (provider === 'local') {
    return analyzeWithLocalAI(data, lang);
  }

  const compactRecords = data.records.slice(0, 60).map((r) => ({
    id: r.id,
    fields: redact(
      Object.fromEntries(
        Object.entries(r.fields)
          .filter(([, v]) => v !== '' && v != null)
          .slice(0, 8),
      ),
    ),
  }));

  const promptPayload = {
    title: data.title,
    url: data.url,
    recordCount: data.records.length,
    records: compactRecords,
    textExcerpt: (data.text || '').slice(0, 3000),
    outputLanguage: lang === 'fa' ? 'Persian (Farsi)' : 'English',
  };

  const systemPrompt =
    `You are a data categorization and summarization analyst. Given scraped records and page text, return ONLY valid JSON with exact keys:\n` +
    `{\n` +
    `  "summary": "2-3 concise sentences summarizing what this page/dataset contains in ${lang === 'fa' ? 'Persian' : 'English'}",\n` +
    `  "highlights": ["short bullet insight 1", "short bullet insight 2", "short bullet insight 3"],\n` +
    `  "recordCategories": { "<record_id>": "<Concise Category Name in ${lang === 'fa' ? 'Persian' : 'English'}>" }\n` +
    `}\n` +
    `Ensure every record id in records has a meaningful category.`;

  let rawModelText = '';
  let usedModel = '';

  if (provider === 'gemini') {
    const apiKey = settings.aiApiKey?.trim();
    if (!apiKey) throw new Error(lang === 'fa' ? 'کلید Gemini API وارد نشده است' : 'Gemini API key is required');
    const model = settings.aiModel?.trim() || 'gemini-2.5-flash';
    usedModel = model;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ parts: [{ text: JSON.stringify(promptPayload) }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
    }
    const json = (await res.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    rawModelText = json.candidates?.[0]?.content?.parts?.[0]?.text || '';
  } else {
    const endpointRaw = settings.aiEndpoint?.trim() || 'https://api.openai.com/v1/chat/completions';
    const endpoint = webUrl(endpointRaw);
    if (!endpoint) throw new Error(lang === 'fa' ? 'آدرس Endpoint نامعتبر است' : 'Invalid AI endpoint URL');
    const apiKey = settings.aiApiKey?.trim();
    const model = settings.aiModel?.trim() || 'gpt-4o-mini';
    usedModel = model;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(promptPayload) },
        ],
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      throw new Error(`AI HTTP ${res.status}: ${(await res.text()).slice(0, 160)}`);
    }
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    rawModelText = json.choices?.[0]?.message?.content || '';
  }

  const parsed = extractJsonObject(rawModelText);
  const localFallback = analyzeWithLocalAI(data, lang);
  const rawMap =
    parsed.recordCategories && typeof parsed.recordCategories === 'object'
      ? (parsed.recordCategories as Record<string, unknown>)
      : {};
  const recordCategories: Record<string, string> = {};
  const counts = new Map<string, number>();

  for (const r of data.records) {
    const aiCat = typeof rawMap[r.id] === 'string' && rawMap[r.id] ? String(rawMap[r.id]) : localFallback.recordCategories[r.id] || (lang === 'fa' ? 'سایر' : 'Other');
    recordCategories[r.id] = aiCat;
    counts.set(aiCat, (counts.get(aiCat) || 0) + 1);
  }

  const categories = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));

  return {
    provider,
    model: usedModel,
    summary: typeof parsed.summary === 'string' && parsed.summary.trim() ? parsed.summary.trim() : localFallback.summary,
    highlights: Array.isArray(parsed.highlights)
      ? parsed.highlights.map((h) => String(h)).filter(Boolean).slice(0, 8)
      : localFallback.highlights,
    categories,
    recordCategories,
    generatedAt: Date.now(),
  };
}

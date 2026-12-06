import { describe, it, expect, vi, afterEach } from 'vitest';
import { detect } from '../../src/engines/detection';
import { normalizeText, normalizeFields } from '../../src/engines/normalization';
import { parseDnrRequestHeaders } from '../../src/utils/headers';
import {
  buildBotSendMessageUrl,
  notificationOriginFor,
  sendBotNotification,
} from '../../src/background/notify';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Iranian site presets fixture verification', () => {
  it('extracts Digikala listing cards accurately', () => {
    document.body.innerHTML = `
      <main>
        <div data-cro="product-card">
          <a href="/product/dkp-1452100/phone">
            <h3>گوشی موبایل سامسونگ گلکسی A55</h3>
            <span data-cro="product-price">۲۳٬۵۰۰٬۰۰۰ تومان</span>
          </a>
        </div>
        <div data-cro="product-card">
          <a href="/product/dkp-1452101/charger">
            <h3>شارژر دیواری ۲۵ وات اصلی</h3>
            <span data-cro="product-price">۹۵۰٬۰۰۰ تومان</span>
          </a>
        </div>
      </main>
    `;
    const d = detect(document, 'https://www.digikala.com/search/category-mobile-phone/');
    expect(d.profileId).toBe('preset_digikala');
    expect(d.profileValid).toBe(true);
    expect(d.records).toHaveLength(2);
    expect(d.records[0]?.fields.name).toBe('گوشی موبایل سامسونگ گلکسی A55');
    expect(d.records[0]?.fields.price).toBe(23500000);
    expect(d.records[1]?.fields.price).toBe(950000);
  });

  it('extracts Torob product comparison cards accurately', () => {
    document.body.innerHTML = `
      <main>
        <div class="ProductCard_card__abc">
          <a href="/p/ab123/ssd"><h2>حافظه اس اس دی سامسونگ 1TB</h2></a>
          <div class="ProductCard_price__xyz">از ۵٬۲۰۰٬۰۰۰ تومان</div>
        </div>
        <div class="ProductCard_card__abc">
          <a href="/p/cd456/ram"><h2>رم دسکتاپ 16GB DDR5</h2></a>
          <div class="ProductCard_price__xyz">از ۳٬۱۰۰٬۰۰۰ تومان</div>
        </div>
      </main>
    `;
    const d = detect(document, 'https://torob.com/search/?query=ssd');
    expect(d.profileId).toBe('preset_torob');
    expect(d.profileValid).toBe(true);
    expect(d.records).toHaveLength(2);
    expect(d.records[0]?.fields.name).toBe('حافظه اس اس دی سامسونگ 1TB');
    expect(d.records[0]?.fields.price).toBe(5200000);
  });

  it('extracts Divar classified cards accurately', () => {
    document.body.innerHTML = `
      <main>
        <article class="kt-post-card">
          <a href="/v/car1">
            <h2 class="kt-post-card__title">پژو ۲۰۶ تیپ ۵ مدل ۱۳۹۹</h2>
            <div class="kt-post-card__description">۶۵۰,۰۰۰,۰۰۰ تومان</div>
          </a>
        </article>
        <article class="kt-post-card">
          <a href="/v/car2">
            <h2 class="kt-post-card__title">دنا پلاس توربو اتوماتیک ۱۴۰۲</h2>
            <div class="kt-post-card__description">توافقی</div>
          </a>
        </article>
      </main>
    `;
    const d = detect(document, 'https://divar.ir/s/tehran/car');
    expect(d.profileId).toBe('preset_divar');
    expect(d.profileValid).toBe(true);
    expect(d.records).toHaveLength(2);
    expect(d.records[0]?.fields.name).toBe('پژو ۲۰۶ تیپ ۵ مدل ۱۳۹۹');
    expect(d.records[0]?.fields.car_model).toBe('پژو 206');
  });

  it('extracts Basalam, Emalls, and Sheypoor listings accurately', () => {
    document.body.innerHTML = `
      <main>
        <div data-element="product-card">
          <a href="/p/1"><h3 class="product-title">زعفران سرگل قائنات یک مثقالی</h3></a>
          <span class="product-price">۶۸۰٬۰۰۰ تومان</span>
        </div>
        <div data-element="product-card">
          <a href="/p/2"><h3 class="product-title">عسل طبیعی سبلان ۹۰۰ گرمی</h3></a>
          <span class="product-price">۴۹۰٬۰۰۰ تومان</span>
        </div>
      </main>
    `;
    const basalam = detect(document, 'https://basalam.com/explore');
    expect(basalam.profileId).toBe('preset_basalam');
    expect(basalam.records).toHaveLength(2);
    expect(basalam.records[0]?.fields.price).toBe(680000);

    document.body.innerHTML = `
      <main>
        <div class="show-item">
          <a href="/prd/1" title="لپ تاپ ایسوس"><h2>لپ تاپ ایسوس Vivobook</h2></a>
          <span class="prd-price">۳۲٬۰۰۰٬۰۰۰ تومان</span>
        </div>
        <div class="show-item">
          <a href="/prd/2" title="لپ تاپ لنوو"><h2>لپ تاپ لنوو IdeaPad</h2></a>
          <span class="prd-price">۲۸٬۵۰۰٬۰۰۰ تومان</span>
        </div>
      </main>
    `;
    const emalls = detect(document, 'https://emalls.ir/products');
    expect(emalls.profileId).toBe('preset_emalls');
    expect(emalls.records).toHaveLength(2);
    expect(emalls.records[1]?.fields.price).toBe(28500000);

    document.body.innerHTML = `
      <main>
        <article class="serp-item">
          <h2><a href="/ads/1">آپارتمان ۱۱۰ متری سعادت آباد</a></h2>
          <strong class="price">۱۵٬۰۰۰٬۰۰۰٬۰۰۰ تومان</strong>
        </article>
        <article class="serp-item">
          <h2><a href="/ads/2">موتورسیکلت کلیک ۱۵۰ صفر</a></h2>
          <strong class="price">۱۲۰٬۰۰۰٬۰۰۰ تومان</strong>
        </article>
      </main>
    `;
    const sheypoor = detect(document, 'https://www.sheypoor.com/tehran');
    expect(sheypoor.profileId).toBe('preset_sheypoor');
    expect(sheypoor.records).toHaveLength(2);
    expect(sheypoor.records[0]?.fields.name).toBe('آپارتمان ۱۱۰ متری سعادت آباد');
  });
});

describe('DNR request headers & Persian text anti-fusing', () => {
  it('parses User-Agent, Referer and Accept-Language for DNR while blocking sensitive headers', () => {
    const headers = parseDnrRequestHeaders(
      'Accept-Language: fa-IR\nReferer: https://google.com/\nCookie: secret=1\nHost: evil.com\nAuthorization: Bearer tok\nX-Bypass: 1',
      'CustomUA/1.0',
    );
    expect(headers).toEqual({
      'User-Agent': 'CustomUA/1.0',
      'Accept-Language': 'fa-IR',
      Referer: 'https://google.com/',
      'X-Bypass': '1',
    });
  });

  it('preserves ZWNJ, decodes entities, preserves multiline descriptions and prevents card word fusing', () => {
    expect(normalizeText('نرم&zwnj;افزار &laquo;مدیریت&raquo;')).toBe('نرم‌افزار «مدیریت»');
    const fields = normalizeFields({
      description: 'خط اول &nbsp; توضیح\nمی‌شود\u200c\u200c بهتر',
    });
    expect(fields.description).toBe('خط اول توضیح\nمی‌شود بهتر');

    document.body.innerHTML = `
      <main><div class="grid">
        <div class="box"><a href="/x/1"><span>قطعه</span><span>موتوری</span></a><span class="price">100000</span></div>
        <div class="box"><a href="/x/2"><span>قطعه</span><span>بدنه</span></a><span class="price">200000</span></div>
      </div></main>
    `;
    const d = detect(document, 'https://shop.test/list');
    expect(d.records[0]?.fields.name).toBe('قطعه موتوری');
  });
});

describe('Telegram and Bale Bot notifications', () => {
  it('builds safe endpoints and dispatches notification when permitted', async () => {
    expect(notificationOriginFor('telegram')).toBe('https://api.telegram.org');
    expect(notificationOriginFor('bale')).toBe('https://tapi.bale.me');
    expect(buildBotSendMessageUrl('bale', '12345:abcXYZ_token')).toBe(
      'https://tapi.bale.me/bot12345:abcXYZ_token/sendMessage',
    );
    expect(() => buildBotSendMessageUrl('telegram', 'bad/token?x=1')).toThrow();

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
    const res = await sendBotNotification(
      { notifyChannel: 'telegram', notifyBotToken: '111:AAA_BBB_CCC_DDD', notifyChatId: '99999' },
      'Test message',
    );
    expect(res.sent).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.telegram.org/bot111:AAA_BBB_CCC_DDD/sendMessage',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});

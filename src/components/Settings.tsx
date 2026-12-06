import { useEffect, useState } from 'react';
import { useUI, saveSettings } from '../sidepanel/store';
import { messages } from '../localization';
import { Scope } from './Scope';
import type { AIProvider, NotifyChannel } from '../types';
import { APPS_SCRIPT_TEMPLATE } from '../exports/sheets';
import { notificationOriginFor, sendBotNotification } from '../background/notify';
import { originPattern } from '../security/policy';

export function Settings() {
  const { settings, config, set } = useUI();
  const t = messages[settings.language];
  const fa = settings.language === 'fa';
  const [origins, setOrigins] = useState<string[]>([]);
  const [copiedScript, setCopiedScript] = useState(false);
  const [testingBot, setTestingBot] = useState(false);
  const [botStatus, setBotStatus] = useState('');

  useEffect(() => {
    void chrome.permissions.getAll().then((p) => setOrigins(p.origins || []));
  }, []);

  const aiProvider: AIProvider = settings.aiProvider || 'local';
  const notifyChannel: NotifyChannel = settings.notifyChannel || 'none';

  const testBotConnection = async () => {
    const origin = notificationOriginFor(notifyChannel);
    if (!origin) return;
    setTestingBot(true);
    setBotStatus('');
    try {
      const ok = await chrome.permissions.request({ origins: [originPattern(origin)] });
      if (!ok) throw new Error(fa ? 'دسترسی ارسال به ربات داده نشد' : 'Bot host permission denied');
      await saveSettings({ ...settings, config });
      const msg = fa
        ? '✅ اتصال ربات Hashira Scraper با موفقیت برقرار شد!'
        : '✅ Hashira Scraper bot connection verified!';
      const res = await sendBotNotification(settings, msg);
      if (!res.sent) throw new Error(res.reason || 'Send failed');
      setBotStatus(fa ? '✓ پیام تست ارسال شد' : '✓ Test message sent');
    } catch (e) {
      setBotStatus(String(e));
    } finally {
      setTestingBot(false);
    }
  };

  return (
    <section>
      <h2>{t.settings}</h2>
      <div className="two-inputs">
        <label>
          {t.language}
          <select
            value={settings.language}
            onChange={(e) => {
              void saveSettings({ ...settings, language: e.target.value as 'en' | 'fa' });
            }}
          >
            <option value="en">English</option>
            <option value="fa">فارسی</option>
          </select>
        </label>
        <label>
          {t.theme}
          <select
            value={settings.theme}
            onChange={(e) => {
              void saveSettings({ ...settings, theme: e.target.value as 'dark' | 'light' });
            }}
          >
            <option value="dark">Dark / تاریک</option>
            <option value="light">Light / روشن</option>
          </select>
        </label>
      </div>

      <details open>
        <summary>
          {fa ? '🤖 هوش مصنوعی (دسته‌بندی و خلاصه‌سازی AI)' : '🤖 AI Smart Categorization & Summary'}
        </summary>
        <label className="block">
          {fa ? 'موتور تحلیل هوشمند (AI Provider)' : 'AI Provider'}
          <select
            value={aiProvider}
            onChange={(e) =>
              void saveSettings({ ...settings, aiProvider: e.target.value as AIProvider })
            }
          >
            <option value="local">
              {fa ? 'تحلیل هوشمند محلی (آفلاین و رایگان - بدون کلید)' : 'Local Offline Classifier (No API key)'}
            </option>
            <option value="gemini">Google Gemini API (BYOK)</option>
            <option value="openai">OpenAI / Ollama / Compatible API</option>
          </select>
        </label>
        {aiProvider !== 'local' && (
          <>
            <div className="two-inputs">
              <label>
                {fa ? 'کلید API' : 'API Key'}
                <input
                  type="password"
                  dir="ltr"
                  placeholder={aiProvider === 'gemini' ? 'AIza...' : 'sk-... (optional for Ollama)'}
                  value={settings.aiApiKey || ''}
                  onChange={(e) => void saveSettings({ ...settings, aiApiKey: e.target.value })}
                />
              </label>
              <label>
                {fa ? 'نام مدل (Model)' : 'Model'}
                <input
                  dir="ltr"
                  placeholder={aiProvider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'}
                  value={settings.aiModel || ''}
                  onChange={(e) => void saveSettings({ ...settings, aiModel: e.target.value })}
                />
              </label>
            </div>
            {aiProvider === 'openai' && (
              <label className="block">
                {fa ? 'آدرس Endpoint (برای OpenAI یا Ollama محلی)' : 'Chat Completions Endpoint URL'}
                <input
                  type="url"
                  dir="ltr"
                  placeholder="https://api.openai.com/v1/chat/completions"
                  value={settings.aiEndpoint || ''}
                  onChange={(e) => void saveSettings({ ...settings, aiEndpoint: e.target.value })}
                />
              </label>
            )}
            <small className="muted">
              {fa
                ? 'کلید شما فقط به‌صورت محلی ذخیره می‌شود و داده تنها با کلیک روی «تحلیل هوشمند AI» و حذف اطلاعات حساس ارسال می‌گردد.'
                : 'Your key stays in local extension storage. Redacted samples are sent only when you click AI Analyze.'}
            </small>
          </>
        )}
      </details>

      <details>
        <summary>
          {fa ? '📊 اتصال مستقیم به Google Sheets و Webhook' : '📊 Google Sheets & Webhook Integration'}
        </summary>
        <label className="block">
          {fa ? 'آدرس وب‌هوک عمومی (Webhook URL)' : 'Webhook URL'}
          <input
            type="url"
            dir="ltr"
            placeholder="https://example.com/api/webhook"
            value={settings.webhookUrl || ''}
            onChange={(e) => void saveSettings({ ...settings, webhookUrl: e.target.value })}
          />
        </label>
        <small className="muted">
          {fa
            ? 'می‌توانید داده‌های استخراج‌شده را از بخش پیش‌نمایش مستقیماً به این آدرس بفرستید.'
            : 'Scraped data can be dispatched directly to this endpoint from Preview.'}
        </small>
        <label className="block">
          {fa ? 'آدرس Google Apps Script Web App (روش سریع گوگل‌شیتس)' : 'Google Apps Script Web App URL'}
          <input
            type="url"
            dir="ltr"
            placeholder="https://script.google.com/macros/s/.../exec"
            value={settings.googleSheetsWebhookUrl || ''}
            onChange={(e) =>
              void saveSettings({ ...settings, googleSheetsWebhookUrl: e.target.value })
            }
          />
        </label>
        <div className="two-inputs">
          <label>
            {fa ? 'شناسه یا لینک گوگل‌شیتس (Sheets API v4)' : 'Spreadsheet ID or URL (API v4)'}
            <input
              dir="ltr"
              placeholder="1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs..."
              value={settings.googleSheetsId || ''}
              onChange={(e) => void saveSettings({ ...settings, googleSheetsId: e.target.value })}
            />
          </label>
          <label>
            {fa ? 'محدوده شیت (Range)' : 'Target Sheet Range'}
            <input
              dir="ltr"
              placeholder="Sheet1!A1"
              value={settings.googleSheetsRange || ''}
              onChange={(e) => void saveSettings({ ...settings, googleSheetsRange: e.target.value })}
            />
          </label>
        </div>
        <label className="block">
          {fa ? 'توکن دسترسی OAuth2 گوگل (اختیاری برای Sheets API v4)' : 'Google OAuth2 Access Token (Sheets API v4)'}
          <input
            type="password"
            dir="ltr"
            placeholder="ya29...."
            value={settings.googleSheetsToken || ''}
            onChange={(e) => void saveSettings({ ...settings, googleSheetsToken: e.target.value })}
          />
        </label>
        <details>
          <summary>
            {fa ? 'راهنمای سریع ساخت لینک Apps Script (بدون نیاز به توکن)' : 'Quick Google Apps Script setup snippet'}
          </summary>
          <p className="muted fine">
            {fa
              ? 'در گوگل‌شیتس منوی Extensions → Apps Script را باز کنید، کد زیر را قرار دهید و با دسترسی Anyone منتشر (Deploy → Web App) کنید:'
              : 'In Google Sheets open Extensions → Apps Script, paste this script, then Deploy as Web App (Anyone):'}
          </p>
          <pre dir="ltr" style={{ fontSize: '10px', overflowX: 'auto' }}>
            {APPS_SCRIPT_TEMPLATE}
          </pre>
          <button
            className="compact"
            onClick={() => {
              void navigator.clipboard.writeText(APPS_SCRIPT_TEMPLATE).then(() => {
                setCopiedScript(true);
                setTimeout(() => setCopiedScript(false), 2000);
              });
            }}
          >
            {copiedScript ? (fa ? '✓ کپی شد' : '✓ Copied') : fa ? 'کپی کد اسکریپت' : 'Copy script'}
          </button>
        </details>
      </details>

      <details>
        <summary>
          {fa ? '🔔 اعلان تلگرام و بله (Telegram / Bale Bot)' : '🔔 Telegram & Bale Notifications'}
        </summary>
        <label className="block">
          {fa ? 'کانال اعلان پایان کار' : 'Completion notification channel'}
          <select
            value={notifyChannel}
            onChange={(e) =>
              void saveSettings({ ...settings, notifyChannel: e.target.value as NotifyChannel })
            }
          >
            <option value="none">{fa ? 'غیرفعال' : 'Disabled'}</option>
            <option value="telegram">Telegram Bot API (api.telegram.org)</option>
            <option value="bale">Bale Messenger Bot (tapi.bale.me)</option>
          </select>
        </label>
        {notifyChannel !== 'none' && (
          <>
            <div className="two-inputs">
              <label>
                {fa ? 'توکن ربات (Bot Token)' : 'Bot Token'}
                <input
                  type="password"
                  dir="ltr"
                  placeholder="123456:ABC-DEF..."
                  value={settings.notifyBotToken || ''}
                  onChange={(e) =>
                    void saveSettings({ ...settings, notifyBotToken: e.target.value })
                  }
                />
              </label>
              <label>
                {fa ? 'شناسه چت / کانال (Chat ID)' : 'Chat ID'}
                <input
                  dir="ltr"
                  placeholder="123456789 or @channel"
                  value={settings.notifyChatId || ''}
                  onChange={(e) => void saveSettings({ ...settings, notifyChatId: e.target.value })}
                />
              </label>
            </div>
            <div className="button-row" style={{ marginTop: '6px' }}>
              <button
                className="compact"
                disabled={testingBot}
                onClick={() => void testBotConnection()}
              >
                {testingBot
                  ? '…'
                  : fa
                    ? '🔔 تست و اجازه ارسال پیام'
                    : '🔔 Test & Allow Bot'}
              </button>
              {botStatus && <span className="muted fine">{botStatus}</span>}
            </div>
          </>
        )}
      </details>

      <label className="block">
        {fa ? 'شناسه مرورگر در صفحه (JS User-Agent)' : 'Page JS Identity (navigator.userAgent)'}
        <select
          value={settings.userAgent || ''}
          onChange={(e) => void saveSettings({ ...settings, userAgent: e.target.value })}
        >
          <option value="">
            {fa ? 'مرورگر پیش‌فرض سیستم' : 'System Default Chrome'}
          </option>
          <option value="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36">
            Chrome Windows 11
          </option>
          <option value="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36">
            Chrome macOS
          </option>
          <option value="Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1">
            iPhone Safari iOS
          </option>
          <option value="Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)">
            Googlebot (JS context)
          </option>
        </select>
      </label>
      <label className="block">
        {fa
          ? 'هدرهای سفارشی HTTP برای API/Pagination/Webhook (Key: Value در هر خط)'
          : 'Custom Fetch Headers for API/Pagination/Webhook (Key: Value per line)'}
        <textarea
          rows={2}
          dir="ltr"
          placeholder="Accept-Language: fa-IR,fa;q=0.9&#10;X-Custom-Client: Hashira"
          value={settings.customHeaders || ''}
          onChange={(e) => void saveSettings({ ...settings, customHeaders: e.target.value })}
        />
      </label>
      <small className="muted">
        {fa
          ? 'هدرهای مجاز مرورگر (مانند Accept-Language، Authorization، X-*) به درخواست‌های API، وب‌هوک و صفحات بعدی ارسال می‌شوند.'
          : 'Fetch-safe headers (Accept-Language, Authorization, X-*) apply to JSON API, pagination fetches, and webhooks.'}
      </small>

      <Scope />
      <button
        className="primary"
        onClick={() => {
          void saveSettings({ ...settings, config }).then(() =>
            set({ notice: fa ? 'تنظیمات ذخیره شد' : 'Defaults saved' }),
          );
        }}
      >
        {fa ? 'ذخیره تنظیمات پیش‌فرض' : 'Save defaults'}
      </button>
      <h3>{t.permission}</h3>
      <p className="muted fine">{t.permissionHelp}</p>
      {origins.map((origin) => (
        <div className="origin-request" key={origin}>
          <code>{origin}</code>
          <button
            onClick={() => {
              void chrome.permissions
                .remove({ origins: [origin] })
                .then(() => setOrigins(origins.filter((o) => o !== origin)));
            }}
          >
            {t.remove}
          </button>
        </div>
      ))}
      <hr />
      <p className="muted">{t.build}</p>
    </section>
  );
}

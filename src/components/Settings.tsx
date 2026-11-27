import { useEffect, useState } from 'react';
import { useUI, saveSettings } from '../sidepanel/store';
import { messages } from '../localization';
import { Scope } from './Scope';
export function Settings() {
  const { settings, config, set } = useUI();
  const t = messages[settings.language];
  const [origins, setOrigins] = useState<string[]>([]);
  useEffect(() => {
    void chrome.permissions.getAll().then((p) => setOrigins(p.origins || []));
  }, []);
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
      <label className="block">
        {settings.language === 'fa' ? 'آدرس وب‌هوک (Webhook URL)' : 'Webhook URL'}
        <input
          type="url"
          placeholder="https://example.com/api/webhook"
          value={settings.webhookUrl || ''}
          onChange={(e) => void saveSettings({ ...settings, webhookUrl: e.target.value })}
        />
        <small className="muted">
          {settings.language === 'fa'
            ? 'می‌توانید داده‌های استخراج‌شده را از بخش پیش‌نمایش مستقیماً به این آدرس بفرستید.'
            : 'Scraped data can be dispatched directly to this endpoint from Preview.'}
        </small>
      </label>
      <label className="block">
        {settings.language === 'fa' ? 'شناسه مرورگر (User-Agent)' : 'Browser Identity (User-Agent)'}
        <select
          value={settings.userAgent || ''}
          onChange={(e) => void saveSettings({ ...settings, userAgent: e.target.value })}
        >
          <option value="">
            {settings.language === 'fa' ? 'مرورگر پیش‌فرض سیستم' : 'System Default Chrome'}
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
            Googlebot (Anti-block bypass)
          </option>
        </select>
      </label>
      <label className="block">
        {settings.language === 'fa'
          ? 'هدرهای سفارشی HTTP (Key: Value در هر خط)'
          : 'Custom HTTP Headers (Key: Value per line)'}
        <textarea
          rows={2}
          placeholder="Accept-Language: fa-IR,fa;q=0.9&#10;Referer: https://google.com/"
          value={settings.customHeaders || ''}
          onChange={(e) => void saveSettings({ ...settings, customHeaders: e.target.value })}
        />
      </label>
      <Scope />
      <button
        className="primary"
        onClick={() => {
          void saveSettings({ ...settings, config }).then(() =>
            set({ notice: settings.language === 'fa' ? 'تنظیمات ذخیره شد' : 'Defaults saved' }),
          );
        }}
      >
        {settings.language === 'fa' ? 'ذخیره تنظیمات پیش‌فرض' : 'Save defaults'}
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

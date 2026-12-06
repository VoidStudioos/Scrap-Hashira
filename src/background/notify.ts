import type { NotifyChannel, Settings } from '../types';
import { originPattern } from '../security/policy';

export function notificationOriginFor(channel?: NotifyChannel): string | undefined {
  if (channel === 'telegram') return 'https://api.telegram.org';
  if (channel === 'bale') return 'https://tapi.bale.me';
  return undefined;
}

export function buildBotSendMessageUrl(channel: NotifyChannel, token: string): string {
  const cleanToken = token.trim();
  if (!cleanToken || /[\s/\\?#]/.test(cleanToken)) {
    throw new Error('Invalid bot token format');
  }
  const origin = notificationOriginFor(channel);
  if (!origin) throw new Error('Notifications channel is disabled');
  return `${origin}/bot${cleanToken}/sendMessage`;
}

/**
 * Dispatches a text notification via Telegram or Bale Bot API without ever persisting
 * or exposing the bot token in diagnostic logs.
 */
export async function sendBotNotification(
  settings: Partial<Settings>,
  message: string,
): Promise<{ sent: boolean; status?: number; reason?: string }> {
  const channel: NotifyChannel = settings.notifyChannel || 'none';
  if (channel === 'none') return { sent: false, reason: 'disabled' };

  const token = settings.notifyBotToken?.trim();
  const chatId = settings.notifyChatId?.trim();
  if (!token || !chatId) return { sent: false, reason: 'missing credentials' };

  const origin = notificationOriginFor(channel)!;
  if (typeof chrome !== 'undefined' && chrome.permissions?.contains) {
    const allowed = await chrome.permissions.contains({ origins: [originPattern(origin)] });
    if (!allowed) {
      return { sent: false, reason: `Permission not granted for ${origin}` };
    }
  }

  const endpoint = buildBotSendMessageUrl(channel, token);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: message.slice(0, 3900),
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(12000),
  });

  if (!res.ok) {
    return { sent: false, status: res.status, reason: `HTTP ${res.status}` };
  }
  return { sent: true, status: res.status };
}

export async function notifyJobFinished(info: {
  name: string;
  startUrl: string;
  state: 'COMPLETED' | 'FAILED';
  pages: number;
  records: number;
  images: number;
  failures: number;
}) {
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    const saved = (await chrome.storage.local.get('settings')) as { settings?: Partial<Settings> };
    const settings = saved?.settings;
    if (!settings || !settings.notifyChannel || settings.notifyChannel === 'none') return;

    const statusIcon = info.state === 'COMPLETED' ? '✅' : '⚠️';
    const fa = settings.language === 'fa';
    const text = fa
      ? `${statusIcon} گزارش اتمام استخراج Hashira Scraper\n` +
        `📌 کار: ${info.name}\n` +
        `🌐 مبدأ: ${info.startUrl}\n` +
        `📊 وضعیت: ${info.state}\n` +
        `📄 صفحات: ${info.pages} | رکوردها: ${info.records} | تصاویر: ${info.images}` +
        (info.failures ? `\n❗ خطاها: ${info.failures}` : '')
      : `${statusIcon} Hashira Scraper Job ${info.state}\n` +
        `Job: ${info.name}\n` +
        `URL: ${info.startUrl}\n` +
        `Pages: ${info.pages} | Records: ${info.records} | Images: ${info.images}` +
        (info.failures ? `\nAttention items: ${info.failures}` : '');

    await sendBotNotification(settings, text);
  } catch {
    /* notification failures must never disrupt durable job state */
  }
}

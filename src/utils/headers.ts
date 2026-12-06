const FORBIDDEN_FETCH_HEADERS = new Set([
  'accept-charset',
  'accept-encoding',
  'access-control-request-headers',
  'access-control-request-method',
  'connection',
  'content-length',
  'cookie',
  'cookie2',
  'date',
  'dnt',
  'expect',
  'host',
  'keep-alive',
  'origin',
  'referer',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'user-agent',
  'via',
]);

const DNR_BLOCKED_HEADERS = new Set([
  'cookie',
  'cookie2',
  'host',
  'authorization',
  'content-length',
  'connection',
  'transfer-encoding',
  'upgrade',
  'proxy-authorization',
]);

function parseRawHeaderLines(raw?: string): [string, string][] {
  if (!raw || typeof raw !== 'string') return [];
  const entries: [string, string][] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const sep = trimmed.indexOf(':');
    if (sep <= 0) continue;
    const key = trimmed.slice(0, sep).trim();
    const value = trimmed.slice(sep + 1).trim();
    if (!key || !value) continue;
    if (!/^[!#$%&'*+\-.^_`|~0-9a-zA-Z]+$/.test(key)) continue;
    if (/[\r\n\0]/.test(value)) continue;
    entries.push([key, value]);
  }
  return entries;
}

/**
 * Parses newline-separated `Key: Value` headers while stripping Fetch-forbidden
 * and control-character headers so network calls never throw TypeError.
 */
export function parseCustomHeaders(raw?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of parseRawHeaderLines(raw)) {
    const lower = key.toLowerCase();
    if (FORBIDDEN_FETCH_HEADERS.has(lower) || lower.startsWith('sec-') || lower.startsWith('proxy-')) {
      continue;
    }
    headers[key] = value;
  }
  return headers;
}

/**
 * Parses safe HTTP request headers (including User-Agent, Referer, Accept-Language, X-*)
 * for Chrome MV3 declarativeNetRequest on user-approved domains only.
 * Never touches Cookie, Host, or Authorization headers.
 */
export function parseDnrRequestHeaders(raw?: string, userAgent?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (typeof userAgent === 'string' && userAgent.trim() && !/[\r\n\0]/.test(userAgent)) {
    headers['User-Agent'] = userAgent.trim().slice(0, 512);
  }
  for (const [key, value] of parseRawHeaderLines(raw)) {
    const lower = key.toLowerCase();
    if (DNR_BLOCKED_HEADERS.has(lower) || lower.startsWith('proxy-')) continue;
    headers[key] = value.slice(0, 1024);
  }
  return headers;
}

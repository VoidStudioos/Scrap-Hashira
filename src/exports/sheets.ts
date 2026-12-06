import type { Settings } from '../types';
import { safeCell, webUrl } from '../security/policy';
import { parseCustomHeaders } from '../utils/headers';

export const APPS_SCRIPT_TEMPLATE = `function doPost(e) {
  var body = JSON.parse(e.postData.contents || '{}');
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getActiveSheet();
  var values = body.values || [];
  if (values.length) {
    var startRow = sheet.getLastRow() + 1;
    sheet.getRange(startRow, 1, values.length, values[0].length).setValues(values);
  }
  return ContentService.createTextOutput(JSON.stringify({ ok: true, rows: values.length }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

/**
 * Extracts a Google Spreadsheet ID from either a bare ID string or a full Google Sheets URL.
 */
export function extractSpreadsheetId(input?: string): string {
  const raw = (input || '').trim();
  if (!raw) return '';
  const match = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (match) return match[1]!;
  return /^[a-zA-Z0-9-_]{10,}$/.test(raw) ? raw : '';
}

/**
 * Converts records to a 2D array `[headers, ...rows]` safe against spreadsheet formula injection.
 */
export function recordsToSheetMatrix(rows: Record<string, unknown>[]): string[][] {
  if (!rows.length) return [];
  const headers = [...new Set(rows.flatMap(Object.keys))];
  const normalizeCell = (v: unknown) =>
    safeCell(v).replace(/[\t\r\n]+/g, ' ');
  return [
    headers.map((h) => normalizeCell(h)),
    ...rows.map((row) => headers.map((h) => normalizeCell(row[h]))),
  ];
}

/**
 * Formats records as Tab-Separated Values ready for direct paste into Google Sheets.
 */
export function toGoogleSheetsTSV(rows: Record<string, unknown>[]): string {
  return recordsToSheetMatrix(rows)
    .map((line) => line.join('\t'))
    .join('\n');
}

/**
 * Pushes extracted rows directly to Google Sheets either via official Sheets API v4
 * (using Spreadsheet ID + OAuth Bearer Token) or via a Google Apps Script Web App URL.
 */
export async function pushToGoogleSheets(
  rows: Record<string, unknown>[],
  meta: { title?: string; url?: string },
  settings: Settings,
): Promise<{ mode: 'api' | 'apps-script'; status: number; rowsSent: number }> {
  const matrix = recordsToSheetMatrix(rows);
  if (!matrix.length) throw new Error('No rows to export to Google Sheets');

  const sheetId = extractSpreadsheetId(settings.googleSheetsId);
  const token = settings.googleSheetsToken?.trim();
  const appsScriptUrl = settings.googleSheetsWebhookUrl?.trim();
  const customHeaders = parseCustomHeaders(settings.customHeaders);

  if (sheetId && token) {
    const range = (settings.googleSheetsRange?.trim() || 'Sheet1!A1').slice(0, 100);
    const endpoint =
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}:append` +
      `?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...customHeaders,
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ values: matrix }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      throw new Error(`Google Sheets API HTTP ${res.status}: ${(await res.text()).slice(0, 180)}`);
    }
    return { mode: 'api', status: res.status, rowsSent: matrix.length };
  }

  const validScriptUrl = appsScriptUrl ? webUrl(appsScriptUrl) : undefined;
  if (validScriptUrl) {
    const res = await fetch(validScriptUrl, {
      method: 'POST',
      // Use text/plain to avoid Google Apps Script CORS preflight rejection on simple requests
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({
        title: meta.title || '',
        url: meta.url || '',
        exportedAt: new Date().toISOString(),
        values: matrix,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) {
      throw new Error(`Apps Script HTTP ${res.status}`);
    }
    return { mode: 'apps-script', status: res.status, rowsSent: matrix.length };
  }

  throw new Error(
    settings.language === 'fa'
      ? 'ابتدا لینک Apps Script یا شناسه و توکن Google Sheets API را در تنظیمات وارد کنید.'
      : 'Configure a Google Apps Script Web App URL or Spreadsheet ID + OAuth Token in Settings first.',
  );
}

import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import { SemanticPreview } from './SemanticPreview';
import type { AIAnalysisResult, Detection } from '../types';
import { useUI } from '../sidepanel/store';
import { messages } from '../localization';
import { originPattern, safeCell, webUrl } from '../security/policy';
import { csv } from '../exports/format';
import { sqlExport } from '../exports/sql';
import { pushToGoogleSheets, toGoogleSheetsTSV } from '../exports/sheets';
import { analyzeWithAI } from '../engines/ai';
import { downloadBlob } from '../utils/download';
import { parseCustomHeaders } from '../utils/headers';

async function ensureHostPermission(targetUrl: string) {
  const valid = webUrl(targetUrl);
  if (!valid) throw new Error('Invalid target URL');
  const origin = new URL(valid).origin;
  if (typeof chrome !== 'undefined' && chrome.permissions?.request) {
    const ok = await chrome.permissions.request({ origins: [originPattern(origin)] });
    if (!ok) throw new Error(`Permission denied for ${origin}`);
  }
}

export function Preview({ data }: { data?: Detection }) {
  const { settings, set } = useUI();
  const t = messages[settings.language];
  const fa = settings.language === 'fa';
  const [copied, setCopied] = useState(false);
  const [copiedSheets, setCopiedSheets] = useState(false);
  const [showFullText, setShowFullText] = useState(false);
  const [sendingWebhook, setSendingWebhook] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState('');
  const [sendingSheets, setSendingSheets] = useState(false);
  const [sheetsStatus, setSheetsStatus] = useState('');
  const [runningAi, setRunningAi] = useState(false);
  const [aiError, setAiError] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);

  const ai: AIAnalysisResult | undefined = data?.aiAnalysis;

  const exportRows = useMemo(() => {
    if (!data) return [];
    if (data.records.length) {
      return data.records.map((r, i) => ({
        '#': i + 1,
        ...(ai?.recordCategories[r.id] ? { ai_category: ai.recordCategories[r.id] } : {}),
        ...r.fields,
        source_url: r.sourceUrl,
      }));
    }
    if (data.tables.length) {
      return data.tables.flatMap((table) =>
        table.rows.map((row, idx) => ({
          '#': idx + 1,
          table: table.caption,
          ...Object.fromEntries(table.headers.map((h, col) => [h, row[col] || ''])),
          source_url: table.sourceUrl,
        })),
      );
    }
    return [];
  }, [data, ai]);

  if (!data)
    return (
      <div className="empty">
        <div className="empty-grid">▦</div>
        <h3>{t.ready}</h3>
        <p>{t.empty}</p>
      </div>
    );

  const fields = [...new Set(data.records.flatMap((r) => Object.keys(r.fields)))].slice(0, 12);
  const textWords = data.text ? data.text.split(/\s+/).filter(Boolean).length : 0;

  const activeCategory =
    selectedCategory && ai?.categories.some((c) => c.name === selectedCategory)
      ? selectedCategory
      : null;

  const visibleRecords =
    activeCategory && ai
      ? data.records.filter((r) => ai.recordCategories[r.id] === activeCategory)
      : data.records;

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const safeRows = exportRows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([k, v]) => [
          safeCell(k),
          typeof v === 'number' || typeof v === 'boolean' ? v : safeCell(v),
        ]),
      ),
    );
    if (safeRows.length) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(safeRows), 'Records');
    }
    data.tables.forEach((table, idx) => {
      const tableRows = table.rows.map((row) =>
        Object.fromEntries(
          table.headers.map((h, col) => [safeCell(h), safeCell(row[col] || '')]),
        ),
      );
      if (tableRows.length) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(tableRows),
          `Table_${idx + 1}`.slice(0, 31),
        );
      }
    });
    if (ai) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet([
          {
            provider: safeCell(ai.provider),
            model: safeCell(ai.model || ''),
            summary: safeCell(ai.summary),
            highlights: safeCell(ai.highlights.join(' | ')),
          },
        ]),
        'AI_Summary',
      );
    }
    if (data.text) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet([
          {
            title: safeCell(data.title),
            url: safeCell(data.url),
            words: textWords,
            text: safeCell(data.text.slice(0, 32000)),
          },
        ]),
        'FullPageText',
      );
    }
    if (!wb.SheetNames.length) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet([
          { title: safeCell(data.title), url: safeCell(data.url), records: 0 },
        ]),
        'Info',
      );
    }
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    void downloadBlob(blob, `${data.title || 'export'}.xlsx`);
  };

  const exportMarkdown = () => {
    const lines: string[] = [
      `# ${data.title || 'Page Extraction'}`,
      `> **URL:** ${data.url}`,
      `> **Date:** ${new Date().toLocaleString(fa ? 'fa-IR' : 'en')}`,
      `> **Records:** ${data.records.length} | **Tables:** ${data.tables.length}`,
      '',
    ];
    if (ai) {
      lines.push(`## ${fa ? 'خلاصه و تحلیل هوشمند (AI)' : 'AI Summary & Categorization'}`);
      lines.push(ai.summary);
      if (ai.highlights.length) {
        lines.push('');
        ai.highlights.forEach((h) => lines.push(`- ${h}`));
      }
      lines.push('');
    }
    if (data.records.length) {
      lines.push(`## ${fa ? 'رکوردها' : 'Records'} (${data.records.length})`);
      const headers = ['#', ...(ai ? ['ai_category'] : []), ...fields];
      lines.push('| ' + headers.join(' | ') + ' |');
      lines.push('| ' + headers.map(() => '---').join(' | ') + ' |');
      data.records.forEach((r, i) => {
        const row = [
          String(i + 1),
          ...(ai ? [String(ai.recordCategories[r.id] || '')] : []),
          ...fields.map((f) => String(r.fields[f] ?? '').replace(/\|/g, '\\|').slice(0, 80)),
        ];
        lines.push('| ' + row.join(' | ') + ' |');
      });
      lines.push('');
    }
    if (data.tables.length) {
      lines.push(`## ${fa ? 'جدول‌ها' : 'Tables'}`);
      data.tables.forEach((table) => {
        lines.push(`### ${table.caption}`);
        lines.push('| ' + table.headers.join(' | ') + ' |');
        lines.push('| ' + table.headers.map(() => '---').join(' | ') + ' |');
        table.rows.slice(0, 50).forEach((r) => {
          lines.push('| ' + r.map((c) => c.replace(/\|/g, '\\|')).join(' | ') + ' |');
        });
        lines.push('');
      });
    }
    if (data.text) {
      lines.push(`## ${fa ? 'متن کامل صفحه' : 'Full Page Text'}`);
      lines.push(data.text);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    void downloadBlob(blob, `${data.title || 'page'}.md`);
  };

  const exportCsvRecords = () => {
    const content = csv(exportRows);
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    void downloadBlob(blob, `${data.title || 'records'}.csv`);
  };

  const exportSqlRecords = () => {
    const content = sqlExport(exportRows, { tableName: data.title || 'hashira_records' });
    const blob = new Blob([content], { type: 'application/sql;charset=utf-8' });
    void downloadBlob(blob, `${data.title || 'records'}.sql`);
  };

  const copySheets = () => {
    const tsv = toGoogleSheetsTSV(exportRows);
    if (!tsv) return;
    void navigator.clipboard.writeText(tsv).then(() => {
      setCopiedSheets(true);
      setTimeout(() => setCopiedSheets(false), 2500);
    });
  };

  const sendGoogleSheets = async () => {
    setSendingSheets(true);
    setSheetsStatus('');
    try {
      const apiTarget = settings.googleSheetsId?.trim() && settings.googleSheetsToken?.trim()
        ? 'https://sheets.googleapis.com/'
        : settings.googleSheetsWebhookUrl?.trim() || '';
      if (apiTarget) await ensureHostPermission(apiTarget);
      const res = await pushToGoogleSheets(
        exportRows,
        { title: data.title, url: data.url },
        settings,
      );
      setSheetsStatus(fa ? `✓ ${res.rowsSent} ردیف ارسال شد` : `✓ ${res.rowsSent} rows sent`);
      setTimeout(() => setSheetsStatus(''), 4000);
    } catch (e) {
      setSheetsStatus(fa ? 'خطا: تنظیمات شیت را بررسی کنید' : 'Sheets error: ' + String(e).slice(0, 32));
      setTimeout(() => setSheetsStatus(''), 5000);
    } finally {
      setSendingSheets(false);
    }
  };

  const sendWebhook = async () => {
    const targetUrl = settings.webhookUrl?.trim();
    if (!targetUrl) {
      setWebhookStatus(fa ? 'آدرس وب‌هوک در تنظیمات خالی است' : 'No Webhook URL set');
      setTimeout(() => setWebhookStatus(''), 3000);
      return;
    }
    setSendingWebhook(true);
    try {
      await ensureHostPermission(targetUrl);
      const extraHeaders = parseCustomHeaders(settings.customHeaders);
      const payload = {
        title: data.title,
        url: data.url,
        adapter: data.adapter,
        extractedAt: new Date().toISOString(),
        aiAnalysis: ai,
        records: data.records.map((r) => ({
          ...r.fields,
          ...(ai?.recordCategories[r.id] ? { ai_category: ai.recordCategories[r.id] } : {}),
        })),
        tables: data.tables.map((table) => ({
          caption: table.caption,
          headers: table.headers,
          rows: table.rows,
        })),
        text: data.text,
      };
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { ...extraHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setWebhookStatus(fa ? `✓ ارسال شد (${res.status})` : `✓ Sent (${res.status})`);
      setTimeout(() => setWebhookStatus(''), 4000);
    } catch (e) {
      setWebhookStatus(fa ? 'خطا در ارسال' : 'Send failed: ' + String(e).slice(0, 24));
      setTimeout(() => setWebhookStatus(''), 4000);
    } finally {
      setSendingWebhook(false);
    }
  };

  const runAi = async () => {
    setRunningAi(true);
    setAiError('');
    setSelectedCategory(null);
    try {
      if (settings.aiProvider === 'gemini') {
        await ensureHostPermission('https://generativelanguage.googleapis.com/');
      } else if (settings.aiProvider === 'openai') {
        await ensureHostPermission(
          settings.aiEndpoint?.trim() || 'https://api.openai.com/v1/chat/completions',
        );
      }
      const result = await analyzeWithAI(data, settings);
      set({ detection: { ...data, aiAnalysis: result } });
    } catch (e) {
      setAiError(String(e));
    } finally {
      setRunningAi(false);
    }
  };

  return (
    <section>
      <div className="section-heading" style={{ flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h2>{t.preview}</h2>
          <span className="badge">{data.adapter}</span>
        </div>
        <div className="button-row" style={{ margin: 0, flexWrap: 'wrap' }}>
          <button
            className="compact primary"
            onClick={exportExcel}
            title="Export as Excel (.xlsx)"
          >
            Excel (.xlsx)
          </button>
          <button className="compact" onClick={exportMarkdown} title="Export as Markdown (.md)">
            Markdown (.md)
          </button>
          <button className="compact" onClick={exportCsvRecords} title="Export as CSV">
            CSV
          </button>
          <button className="compact" onClick={exportSqlRecords} title="Export as SQL (.sql)">
            SQL (.sql)
          </button>
          <button
            className="compact"
            onClick={copySheets}
            disabled={!exportRows.length}
            title="Copy rows as TSV for Google Sheets"
          >
            {copiedSheets ? (fa ? '✓ کپی شد' : '✓ Copied') : fa ? '📋 کپی شیت' : '📋 Sheets TSV'}
          </button>
          <button
            className="compact"
            onClick={() => void sendGoogleSheets()}
            disabled={sendingSheets || !exportRows.length}
            title="Send rows to Google Sheets API / Apps Script"
          >
            {sendingSheets
              ? '…'
              : sheetsStatus || (fa ? '📊 گوگل‌شیتس' : '📊 Google Sheets')}
          </button>
          <button
            className="compact"
            onClick={() => void sendWebhook()}
            disabled={sendingWebhook}
            title="Send payload to Webhook"
          >
            {sendingWebhook ? '…' : webhookStatus || (fa ? '🚀 وب‌هوک' : '🚀 Webhook')}
          </button>
          <button
            className="compact"
            onClick={() => void runAi()}
            disabled={runningAi}
            title="AI Smart Categorization & Summarization"
          >
            {runningAi ? '…' : fa ? '🤖 تحلیل AI' : '🤖 AI Insights'}
          </button>
        </div>
      </div>

      {aiError && <p className="warning">{aiError}</p>}

      {ai && (
        <div className="ai-card">
          <div className="section-heading" style={{ marginBottom: '6px' }}>
            <strong>{fa ? '🤖 خلاصه و دسته‌بندی هوشمند' : '🤖 AI Summary & Categories'}</strong>
            <span className="badge">{ai.model || ai.provider}</span>
          </div>
          <p className="ai-summary">{ai.summary}</p>
          {ai.highlights.length > 0 && (
            <ul className="ai-highlights">
              {ai.highlights.map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          )}
          {ai.categories.length > 0 && (
            <div className="preset-row" style={{ marginTop: '8px', flexWrap: 'wrap' }}>
              <button
                className={activeCategory === null ? 'selected compact' : 'compact'}
                onClick={() => setSelectedCategory(null)}
              >
                {fa ? 'همه' : 'All'} ({data.records.length})
              </button>
              {ai.categories.map((c) => (
                <button
                  key={c.name}
                  className={activeCategory === c.name ? 'selected compact' : 'compact'}
                  onClick={() => setSelectedCategory(activeCategory === c.name ? null : c.name)}
                >
                  {c.name} ({c.count})
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="metrics-strip">
        <span>
          {visibleRecords.length}
          {activeCategory ? ` / ${data.records.length}` : ''} {t.records}
        </span>
        <span>
          {data.tables.length} {t.tables}
        </span>
        <span>
          {data.images.length} {t.images}
        </span>
        {data.text ? (
          <span>
            {textWords.toLocaleString(fa ? 'fa-IR' : 'en')} {fa ? 'کلمه متن' : 'words'}
          </span>
        ) : null}
      </div>

      <div className="data-table">
        <table>
          <thead>
            <tr>
              <th>#</th>
              {ai && <th>{fa ? 'دسته AI' : 'AI Category'}</th>}
              {fields.map((f) => (
                <th key={f}>{f}</th>
              ))}
              <th>{t.confidence}</th>
            </tr>
          </thead>
          <tbody>
            {visibleRecords.slice(0, 50).map((r, i) => (
              <tr key={r.id + '_' + i}>
                <td className="muted">{i + 1}</td>
                {ai && (
                  <td>
                    <span className="badge">{ai.recordCategories[r.id] || '—'}</span>
                  </td>
                )}
                {fields.map((f) => (
                  <td key={f} title={String(r.fields[f] ?? '')}>
                    {typeof r.fields[f] === 'object'
                      ? JSON.stringify(r.fields[f])
                      : String(r.fields[f] ?? '—')}
                  </td>
                ))}
                <td>
                  <span className="confidence">{Math.round(r.confidence * 100)}%</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {data.text ? (
        <div
          className="full-text-card"
          style={{
            marginTop: '16px',
            borderTop: '1px solid var(--border)',
            paddingTop: '12px',
          }}
        >
          <div className="section-heading" style={{ marginBottom: '8px' }}>
            <h3
              style={{
                margin: 0,
                fontSize: '13px',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <span>📄</span>
              <span>{fa ? 'متن کامل صفحه' : 'Full Page Text'}</span>
              <span className="badge">
                {textWords.toLocaleString(fa ? 'fa-IR' : 'en')} {fa ? 'کلمه' : 'words'}
              </span>
            </h3>
            <div className="button-row" style={{ margin: 0 }}>
              <button
                className="compact"
                onClick={() => {
                  void navigator.clipboard.writeText(data.text || '').then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  });
                }}
              >
                {copied ? (fa ? '✓ کپی شد' : '✓ Copied') : fa ? '📋 کپی متن' : '📋 Copy'}
              </button>
              <button
                className="compact"
                onClick={() => {
                  const blob = new Blob([data.text || ''], {
                    type: 'text/plain;charset=utf-8',
                  });
                  void downloadBlob(blob, `${data.title || 'page-text'}.txt`);
                }}
              >
                {fa ? '💾 دانلود (.txt)' : '💾 Download (.txt)'}
              </button>
              <button className="compact" onClick={() => setShowFullText(!showFullText)}>
                {showFullText ? (fa ? 'بستن' : 'Collapse') : fa ? 'مشاهده' : 'View'}
              </button>
            </div>
          </div>
          {showFullText && (
            <textarea
              readOnly
              value={data.text}
              style={{
                width: '100%',
                minHeight: '180px',
                maxHeight: '360px',
                fontSize: '12px',
                lineHeight: '1.6',
                padding: '8px 10px',
                borderRadius: '6px',
                border: '1px solid var(--border)',
                background: 'var(--surface-2, #182026)',
                color: 'var(--text, #f5f8fa)',
                resize: 'vertical',
                fontFamily: 'inherit',
              }}
            />
          )}
        </div>
      ) : null}

      <p className="muted fine">{t.limit}</p>
      <SemanticPreview data={data.semantic} />
    </section>
  );
}

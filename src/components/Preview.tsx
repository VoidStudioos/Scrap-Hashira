import { useState } from 'react';
import * as XLSX from 'xlsx';
import { SemanticPreview } from './SemanticPreview';
import type { Detection } from '../types';
import { useUI } from '../sidepanel/store';
import { messages } from '../localization';
import { safeFilename } from '../security/policy';
import { csv } from '../exports/format';

export function Preview({ data }: { data?: Detection }) {
  const { settings } = useUI();
  const t = messages[settings.language];
  const [copied, setCopied] = useState(false);
  const [showFullText, setShowFullText] = useState(false);
  const [sendingWebhook, setSendingWebhook] = useState(false);
  const [webhookStatus, setWebhookStatus] = useState('');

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

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    const recordRows = data.records.map((r, i) => ({
      '#': i + 1,
      ...Object.fromEntries(
        Object.entries(r.fields).map(([k, v]) => [
          k,
          typeof v === 'object' ? JSON.stringify(v) : v,
        ]),
      ),
      source_url: r.sourceUrl,
    }));
    if (recordRows.length) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(recordRows), 'Records');
    }
    data.tables.forEach((table, idx) => {
      const tableRows = table.rows.map((row) =>
        Object.fromEntries(table.headers.map((h, col) => [h, row[col] || ''])),
      );
      if (tableRows.length) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(tableRows),
          `Table_${idx + 1}`.slice(0, 31),
        );
      }
    });
    if (data.text) {
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet([
          {
            title: data.title,
            url: data.url,
            words: textWords,
            text: data.text,
          },
        ]),
        'FullPageText',
      );
    }
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const blob = new Blob([buf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const filename = safeFilename(`${data.title || 'export'}.xlsx`);
    void chrome.downloads.download({ url, filename, saveAs: true });
  };

  const exportMarkdown = () => {
    const lines: string[] = [
      `# ${data.title || 'Page Extraction'}`,
      `> **URL:** ${data.url}`,
      `> **Date:** ${new Date().toLocaleString(settings.language === 'fa' ? 'fa-IR' : 'en')}`,
      `> **Records:** ${data.records.length} | **Tables:** ${data.tables.length}`,
      '',
    ];
    if (data.records.length) {
      lines.push(
        `## ${settings.language === 'fa' ? 'رکوردها' : 'Records'} (${data.records.length})`,
      );
      const headers = ['#', ...fields];
      lines.push('| ' + headers.join(' | ') + ' |');
      lines.push('| ' + headers.map(() => '---').join(' | ') + ' |');
      data.records.forEach((r, i) => {
        const row = [
          String(i + 1),
          ...fields.map((f) => String(r.fields[f] ?? '').replace(/\|/g, '\\|').slice(0, 80)),
        ];
        lines.push('| ' + row.join(' | ') + ' |');
      });
      lines.push('');
    }
    if (data.tables.length) {
      lines.push(`## ${settings.language === 'fa' ? 'جدول‌ها' : 'Tables'}`);
      data.tables.forEach((t) => {
        lines.push(`### ${t.caption}`);
        lines.push('| ' + t.headers.join(' | ') + ' |');
        lines.push('| ' + t.headers.map(() => '---').join(' | ') + ' |');
        t.rows.slice(0, 50).forEach((r) => {
          lines.push('| ' + r.map((c) => c.replace(/\|/g, '\\|')).join(' | ') + ' |');
        });
        lines.push('');
      });
    }
    if (data.text) {
      lines.push(`## ${settings.language === 'fa' ? 'متن کامل صفحه' : 'Full Page Text'}`);
      lines.push(data.text);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const filename = safeFilename(`${data.title || 'page'}.md`);
    void chrome.downloads.download({ url, filename, saveAs: true });
  };

  const exportCsvRecords = () => {
    const rows = data.records.map((r, i) => ({
      '#': i + 1,
      ...r.fields,
      source_url: r.sourceUrl,
    }));
    const content = csv(rows);
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const filename = safeFilename(`${data.title || 'records'}.csv`);
    void chrome.downloads.download({ url, filename, saveAs: true });
  };

  const sendWebhook = async () => {
    const targetUrl = settings.webhookUrl?.trim();
    if (!targetUrl) {
      setWebhookStatus(
        settings.language === 'fa' ? 'آدرس وب‌هوک در تنظیمات خالی است' : 'No Webhook URL set',
      );
      setTimeout(() => setWebhookStatus(''), 3000);
      return;
    }
    setSendingWebhook(true);
    try {
      const payload = {
        title: data.title,
        url: data.url,
        adapter: data.adapter,
        extractedAt: new Date().toISOString(),
        records: data.records.map((r) => r.fields),
        tables: data.tables.map((t) => ({
          caption: t.caption,
          headers: t.headers,
          rows: t.rows,
        })),
        text: data.text,
      };
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setWebhookStatus(
        settings.language === 'fa' ? `✓ ارسال شد (${res.status})` : `✓ Sent (${res.status})`,
      );
      setTimeout(() => setWebhookStatus(''), 4000);
    } catch (e) {
      setWebhookStatus(
        settings.language === 'fa' ? 'خطا در ارسال' : 'Send failed: ' + String(e).slice(0, 20),
      );
      setTimeout(() => setWebhookStatus(''), 4000);
    } finally {
      setSendingWebhook(false);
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
          <button
            className="compact"
            onClick={() => void sendWebhook()}
            disabled={sendingWebhook}
            title="Send payload to Webhook"
          >
            {sendingWebhook
              ? '…'
              : webhookStatus || (settings.language === 'fa' ? '🚀 وب‌هوک' : '🚀 Webhook')}
          </button>
        </div>
      </div>
      <div className="metrics-strip">
        <span>
          {data.records.length} {t.records}
        </span>
        <span>
          {data.tables.length} {t.tables}
        </span>
        <span>
          {data.images.length} {t.images}
        </span>
        {data.text ? (
          <span>
            {textWords.toLocaleString(settings.language === 'fa' ? 'fa-IR' : 'en')}{' '}
            {settings.language === 'fa' ? 'کلمه متن' : 'words'}
          </span>
        ) : null}
      </div>
      <div className="data-table">
        <table>
          <thead>
            <tr>
              <th>#</th>
              {fields.map((f) => (
                <th key={f}>{f}</th>
              ))}
              <th>{t.confidence}</th>
            </tr>
          </thead>
          <tbody>
            {data.records.slice(0, 50).map((r, i) => (
              <tr key={r.id + '_' + i}>
                <td className="muted">{i + 1}</td>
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
              <span>{settings.language === 'fa' ? 'متن کامل صفحه' : 'Full Page Text'}</span>
              <span className="badge">
                {textWords.toLocaleString(settings.language === 'fa' ? 'fa-IR' : 'en')}{' '}
                {settings.language === 'fa' ? 'کلمه' : 'words'}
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
                {copied
                  ? settings.language === 'fa'
                    ? '✓ کپی شد'
                    : '✓ Copied'
                  : settings.language === 'fa'
                    ? '📋 کپی متن'
                    : '📋 Copy'}
              </button>
              <button
                className="compact"
                onClick={() => {
                  const blob = new Blob([data.text || ''], {
                    type: 'text/plain;charset=utf-8',
                  });
                  const url = URL.createObjectURL(blob);
                  const filename = safeFilename(`${data.title || 'page-text'}.txt`);
                  void chrome.downloads.download({ url, filename, saveAs: true });
                }}
              >
                {settings.language === 'fa' ? '💾 دانلود (.txt)' : '💾 Download (.txt)'}
              </button>
              <button
                className="compact"
                onClick={() => setShowFullText(!showFullText)}
              >
                {showFullText
                  ? settings.language === 'fa'
                    ? 'بستن'
                    : 'Collapse'
                  : settings.language === 'fa'
                    ? 'مشاهده'
                    : 'View'}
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
                direction: /[\u0600-\u06FF]/.test(data.text.slice(0, 100)) ? 'rtl' : 'ltr',
              }}
            />
          )}
        </div>
      ) : null}

      <SemanticPreview data={data.semantic} />
      {data.records.length > 50 && <p className="muted fine">{t.limit}</p>}
      {data.warnings.map((w, i) => (
        <div key={i} className="warning">
          {w}
        </div>
      ))}
    </section>
  );
}

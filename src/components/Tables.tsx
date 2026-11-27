import { useUI } from '../sidepanel/store';
import { messages } from '../localization';
import { csv } from '../exports/format';
import { safeFilename } from '../security/policy';
import type { TableData } from '../types';

export function Tables() {
  const { settings, detection } = useUI();
  const t = messages[settings.language];

  const exportCsv = (table: TableData) => {
    const rows = table.rows.map((row) =>
      Object.fromEntries(table.headers.map((h, i) => [h, row[i] || ''])),
    );
    const content = csv(rows);
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const filename = safeFilename(`${table.caption || 'table'}.csv`);
    void chrome.downloads.download({ url, filename, saveAs: true });
  };

  const exportJson = (table: TableData) => {
    const rows = table.rows.map((row) =>
      Object.fromEntries(table.headers.map((h, i) => [h, row[i] || ''])),
    );
    const content = JSON.stringify(rows, null, 2);
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const filename = safeFilename(`${table.caption || 'table'}.json`);
    void chrome.downloads.download({ url, filename, saveAs: true });
  };

  return (
    <section>
      <h2>{t.tables}</h2>
      {!detection && <p className="empty">{t.empty}</p>}
      {detection?.tables.map((table) => (
        <div className="table-card" key={table.id}>
          <div className="section-heading">
            <h3>
              {table.caption}{' '}
              <span className="badge">
                {table.rows.length} × {table.headers.length}
              </span>
            </h3>
            <div className="button-row" style={{ margin: 0 }}>
              <button onClick={() => exportCsv(table)} title="Export table as CSV">
                CSV
              </button>
              <button onClick={() => exportJson(table)} title="Export table as JSON">
                JSON
              </button>
            </div>
          </div>
          <div className="data-table">
            <table>
              <thead>
                <tr>
                  {table.headers.map((h, i) => (
                    <th key={i}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {table.rows.slice(0, 100).map((r, i) => (
                  <tr key={i}>
                    {r.map((c, n) => (
                      <td key={n}>{c}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>Raw HTML</summary>
            <pre>{table.raw}</pre>
          </details>
        </div>
      ))}
    </section>
  );
}

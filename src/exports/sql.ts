function cleanIdentifier(raw: string, fallback: string): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim();
  return cleaned || fallback;
}

function quoteIdent(ident: string): string {
  return `"${cleanIdentifier(ident, 'col').replace(/"/g, '""')}"`;
}

function safeTableName(raw?: string): string {
  const base = (raw || '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
  if (!base || /^\d/.test(base)) return base ? `t_${base}` : 'hashira_records';
  return base;
}

function inferSqlType(values: unknown[]): string {
  let hasFloat = false;
  let hasInt = false;
  let hasBool = false;
  let hasText = false;

  for (const v of values) {
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'boolean') {
      hasBool = true;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      if (Number.isInteger(v)) hasInt = true;
      else hasFloat = true;
    } else {
      hasText = true;
    }
  }

  if (hasText) return 'TEXT';
  if (hasFloat) return 'REAL';
  if (hasInt && !hasBool) return 'INTEGER';
  if (hasBool && !hasInt) return 'BOOLEAN';
  return 'TEXT';
}

function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  const raw = typeof value === 'object' ? JSON.stringify(value) : String(value);
  const safe = raw.replace(/\0/g, '').replace(/'/g, "''");
  return `'${safe}'`;
}

/**
 * Generates an ANSI-compatible SQL script containing `CREATE TABLE IF NOT EXISTS`
 * and batched `INSERT INTO ... VALUES` statements with strict literal escaping.
 */
export function sqlExport(
  rows: Record<string, unknown>[],
  options: { tableName?: string; includeCreateTable?: boolean } = {},
): string {
  const table = safeTableName(options.tableName);
  const lines: string[] = [
    `-- Hashira Scraper SQL Export`,
    `-- Generated: ${new Date().toISOString()}`,
    `-- Rows: ${rows.length}`,
    '',
  ];

  if (!rows.length) {
    return lines.join('\n');
  }

  const headers = [...new Set(rows.flatMap(Object.keys))];
  if (!headers.length) return lines.join('\n');

  if (options.includeCreateTable !== false) {
    const colsDef = headers.map((h) => {
      const colType = inferSqlType(rows.map((r) => r[h]));
      return `  ${quoteIdent(h)} ${colType}`;
    });
    lines.push(`CREATE TABLE IF NOT EXISTS ${quoteIdent(table)} (`);
    lines.push(colsDef.join(',\n'));
    lines.push(');');
    lines.push('');
  }

  const colList = headers.map(quoteIdent).join(', ');
  const batchSize = 50;
  for (let i = 0; i < rows.length; i += batchSize) {
    const chunk = rows.slice(i, i + batchSize);
    const valuesBlock = chunk
      .map((row) => `  (${headers.map((h) => sqlLiteral(row[h])).join(', ')})`)
      .join(',\n');
    lines.push(`INSERT INTO ${quoteIdent(table)} (${colList}) VALUES`);
    lines.push(`${valuesBlock};`);
    lines.push('');
  }

  return lines.join('\n');
}

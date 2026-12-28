import type { Labels, Row } from '../api/types.ts';

/**
 * The rows of a screen as a CSV file that Excel opens correctly. Numbers are
 * plain, so that a spreadsheet can calculate with them.
 */
export function toCsv(rows: Row[], columns: string[], { sources }: Pick<Labels, 'sources'>): string {
  const source = sources.map(({ provider, badge }) => `${provider} (${badge})`).join(', ');
  const head = ['Symbol', 'Company', 'Sector label', 'As of', 'Stale', ...columns, 'Notes', 'Source'];
  const lines = rows.map(({ symbol, company, sector, as_of_date, stale, values, notes }) => [symbol, company, sector, as_of_date, stale ? 'yes' : 'no', ...columns.map((name) => values[name] ?? null), notes.join(' | '), source]);
  return `\uFEFF${[head, ...lines].map((line) => line.map(cell).join(',')).join('\r\n')}\r\n`; // Without the mark in front, Excel misreads letters such as é.
}

function cell(value: string | number | string[] | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = Array.isArray(value) ? value.join('; ') : value;
  const harmless = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; // A spreadsheet would run it as a formula.
  return /[",\r\n]/.test(harmless) ? `"${harmless.replaceAll('"', '""')}"` : harmless;
}

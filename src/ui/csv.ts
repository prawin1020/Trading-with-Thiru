import type { Row, ScreenAnswer } from '../api/types.ts';

/**
 * The rows of a screen as a CSV file that Excel opens correctly. Numbers are
 * plain, so that a spreadsheet can calculate with them. The first lines say how
 * the list came about. They begin with #, which most programs can skip.
 */
export function toCsv(rows: Row[], { query_canonical, universe, columns, total_matched, total_tested, excluded, data_as_of, sources, disclaimer }: ScreenAnswer): string {
  const about = [
    `Query: ${query_canonical}`,
    `Universe: ${universe.name} (${universe.stocks} stocks)`,
    `Result: ${total_matched} matched of ${total_tested} tested, ${excluded.stale} stale left out`,
    `Data as of: ${data_as_of}, end of day, from ${sources.map(({ provider }) => provider).join(', ')}`,
    disclaimer,
  ];
  const head = ['Symbol', 'Company', 'Sector label', 'As of', 'Stale', ...columns, 'Notes'];
  const lines = rows.map(({ symbol, company, sector, as_of_date, stale, values, notes }) => [symbol, company, sector, as_of_date, stale ? 'yes' : 'no', ...columns.map((name) => values[name] ?? null), notes.join(' | ')]);
  const text = [...about.map((line) => `# ${line}`), ...[head, ...lines].map((line) => line.map(cell).join(','))];
  return `\uFEFF${text.join('\r\n')}\r\n`; // Without the mark in front, Excel misreads letters such as é.
}

function cell(value: string | number | string[] | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  const text = Array.isArray(value) ? value.join('; ') : value;
  const harmless = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; // A spreadsheet would run it as a formula.
  return /[",\r\n]/.test(harmless) ? `"${harmless.replaceAll('"', '""')}"` : harmless;
}

/** screen-20261228-1905.csv, by the clock of the reader. */
export function csvName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `screen-${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}.csv`;
}

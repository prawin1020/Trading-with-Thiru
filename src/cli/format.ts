import type { Break } from '../market/adjust.ts';
import type { Source } from '../market/nse-api.ts';

export { DISCLAIMER } from '../labels.ts';

type Column = { title: string; align?: 'left' | 'right' };

export function table(columns: Column[], rows: string[][]): string {
  const widths = columns.map((column, i) => Math.max(column.title.length, ...rows.map((row) => (row[i] ?? '').length)));
  const line = (cells: string[]) =>
    cells
      .map((cell, i) => (columns[i]?.align === 'left' ? cell.padEnd(widths[i]!) : cell.padStart(widths[i]!)))
      .join('  ')
      .trimEnd();
  return [line(columns.map((c) => c.title)), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

export const price = (n: number | null) => n?.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? 'n/a';

/** What stands beside made-up fundamentals wherever they are shown. */
export const SYNTHETIC = 'SYNTHETIC FIXTURE: these figures are made up. They are no fundamentals of any company.';

/** Signed, without a % sign: column titles carry the unit. */
export const pct = (n: number | null | undefined) => (n == null ? 'n/a' : `${n > 0 ? '+' : ''}${n.toFixed(2)}`);

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** en-GB abbreviates September to four letters, which breaks column alignment. */
export const day = (date: string | Date) => dayFormat.format(new Date(date)).replace('Sept', 'Sep');
export const clock = (time = new Date()) => `${timeFormat.format(time)} IST`;
export const moment = (date: string | Date) => `${day(date)} ${clock(new Date(date))}`;

export function badge({ freshness, asOf }: Source): string {
  if (!asOf) return `[${freshness}, NSE gives no data time]`;
  return `[${freshness} ${asOf.includes('T') ? moment(asOf) : day(asOf)}]`;
}

/** One line per tool, dated by its oldest data so the table never looks fresher than it is. */
export function sourceLines(sources: Source[]): string {
  const oldest = new Map<string, Source>();
  for (const source of sources) {
    const key = `${source.server} / ${source.tool}`;
    const seen = oldest.get(key);
    if (!seen || (source.asOf ?? '') < (seen.asOf ?? '')) oldest.set(key, source);
  }
  return [...oldest]
    .map(([name, source]) => `  ${name} ${badge(source)}, fetched ${moment(source.fetchedAt)}${source.cached ? ' (cached)' : ''}`)
    .join('\n');
}

export const unadjusted = (breaks: Break[]) =>
  breaks.length === 0 ? '' : `UNADJUSTED: ${breaks.map((b) => `${b.reason} on ${day(b.date)}`).join('; ')}`;

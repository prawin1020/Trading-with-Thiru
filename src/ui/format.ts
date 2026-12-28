import type { FieldInfo, FieldValue, IsoDate } from '../api/types.ts';
import { IST_OFFSET_MS } from '../market/dates.ts';

/** Indian grouping: 1,23,456.70. */
const twoDecimals = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export const formatPrice = (value: number): string => twoDecimals.format(value);
export const formatCount = (value: number): string => whole.format(value);

/** Without a "-0.00". The % stands in the heading of the column. */
const share = (value: number): string => (Number(value.toFixed(2)) === 0 ? '0.00' : value.toFixed(2));

/** The same with a plus sign, for a change or a distance. */
export const formatPercent = (value: number): string => (Number(share(value)) > 0 ? `+${share(value)}` : share(value));

/** How a value looks in the table. The unit of the field decides. */
export function formatValue(value: FieldValue, { unit, sign }: Pick<FieldInfo, 'unit' | 'sign'>): string {
  if (value === null) return BLANK;
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'string') return value;
  switch (unit) {
    case '%':
      return sign ? formatPercent(value) : share(value); // A share of something, such as ROCE, has no direction.
    case 'x':
      return `${value.toFixed(2)}x`;
    case '0-100':
      return value.toFixed(1);
    case 'shares':
      return formatCount(value);
    default:
      return formatPrice(value);
  }
}

/** Stands where a value is missing. */
export const BLANK = '—';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 24 Dec 2026 */
export function formatDate(date: IsoDate): string {
  const [year, month, day] = date.split('-').map(Number);
  return `${day} ${MONTHS[month! - 1]} ${year}`;
}

/** 27 Dec 2026, 02:39 IST. NSE's time, wherever the reader is. */
export function formatMoment(moment: string): string {
  const inIndia = new Date(Date.parse(moment) + IST_OFFSET_MS).toISOString();
  return `${formatDate(inIndia.slice(0, 10))}, ${inIndia.slice(11, 16)} IST`;
}

/** The API writes 2026-12-24 inside its sentences too. */
export const withReadableDates = (text: string): string => text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, formatDate);

/** The API's suggestions have no full stop. A question keeps its mark. */
export const sentence = (text: string): string => (/[.?!]$/.test(text) ? text : `${text}.`);

export const plural = (count: number, one: string, many = `${one}s`): string => `${formatCount(count)} ${count === 1 ? one : many}`;

/** Trading dates are plain `yyyy-MM-dd` strings, so they compare and sort as text. */
export type IsoDate = string;

export const IST_OFFSET_MS = 5.5 * 60 * 60_000; // India has no daylight saving.

/** The calendar day in India at this moment. */
export function istDate(ms: number): IsoDate {
  return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Clamps to the month's last day (31 May minus 3 months is 28 February), as NSE's own tools do. */
export function addMonths(date: IsoDate, months: number): IsoDate {
  const d = new Date(`${date}T00:00:00Z`);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, lastDay));
  return d.toISOString().slice(0, 10);
}

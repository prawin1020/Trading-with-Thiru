import { addDays, istDate, type IsoDate } from '../market/dates.ts';
import { NotReadyError, type Queries } from './client.ts';

/** Relative strength is measured against this index, and its history tells which days had trading. */
export const BENCHMARK = 'Nifty 50';

/** Trading days on record, oldest first. NSE's tools offer no holiday calendar, so an index's history has to serve as one. */
export async function tradingDays(db: Queries, { before, limit }: { before?: IsoDate; limit?: number } = {}): Promise<IsoDate[]> {
  const rows = await db.indexBar.findMany({
    where: { index: { name: BENCHMARK }, ...(before ? { date: { lt: before } } : {}) },
    orderBy: { date: 'desc' },
    select: { date: true },
    ...(limit ? { take: limit } : {}),
  });
  return rows.map((row) => row.date).reverse();
}

/** The newest day on record, or undefined before the first load. */
export async function latestDay(db: Queries): Promise<IsoDate | undefined> {
  return (await tradingDays(db, { limit: 1 }))[0];
}

/** The same for everything that cannot do without prices. */
export async function newestDay(db: Queries): Promise<IsoDate> {
  const day = await latestDay(db);
  if (!day) throw new NotReadyError('The database holds no prices yet. Load them with: npm run sync -- backfill');
  return day;
}

const SETTLED_BY_HOUR = 18; // The hour from which NSE's end-of-day files are normally complete, as in the cache rules.

/** The newest day that should have been published by now, holidays aside. */
export function expectedDay(now: number): IsoDate {
  let day = istDate(now - SETTLED_BY_HOUR * 60 * 60_000);
  while (isWeekend(day)) day = addDays(day, -1);
  return day;
}

/** How many days should have been published after this one, holidays aside. */
export function expectedDaysAfter(day: IsoDate, now: number): number {
  let days = 0;
  for (const last = expectedDay(now); day < last; ) {
    day = addDays(day, 1);
    if (!isWeekend(day)) days++;
  }
  return days;
}

const isWeekend = (day: IsoDate) => [0, 6].includes(new Date(day).getUTCDay());

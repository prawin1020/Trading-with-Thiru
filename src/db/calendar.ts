import type { IsoDate } from '../market/dates.ts';
import type { Db } from './client.ts';

/** Relative strength is measured against this index, and its history tells which days had trading. */
export const BENCHMARK = 'Nifty 50';

/** Trading days on record, oldest first. NSE's tools offer no holiday calendar, so an index's history has to serve as one. */
export async function tradingDays(db: Db, { before, limit }: { before?: IsoDate; limit?: number } = {}): Promise<IsoDate[]> {
  const rows = await db.indexBar.findMany({
    where: { index: { name: BENCHMARK }, ...(before ? { date: { lt: before } } : {}) },
    orderBy: { date: 'desc' },
    select: { date: true },
    ...(limit ? { take: limit } : {}),
  });
  return rows.map((row) => row.date).reverse();
}

/** The newest day on record, or undefined before the first load. */
export async function latestDay(db: Db): Promise<IsoDate | undefined> {
  return (await tradingDays(db, { limit: 1 }))[0];
}

import type { Queries } from '../db/client.ts';
import type { IsoDate } from '../market/dates.ts';

export interface PriceSource {
  provider: string;
  firstFetched: Date;
  lastFetched: Date;
}

/** Where a day's prices came from, and when the first and the last of them were fetched. For one stock, or for the whole market. */
export async function priceSources(db: Queries, date: IsoDate, symbol: string | null = null): Promise<PriceSource[]> {
  const rows = await db.$queryRaw<{ provider: string; first: string; last: string }[]>`
    SELECT source AS provider, min(fetched_at) AS first, max(fetched_at) AS last FROM (
      SELECT source, fetched_at FROM daily_bars WHERE date = ${date} AND (${symbol} IS NULL OR symbol = ${symbol})
      UNION ALL SELECT source, fetched_at FROM index_bars WHERE date = ${date}
    ) GROUP BY source`;
  return rows.map(({ provider, first, last }) => ({ provider, firstFetched: new Date(first), lastFetched: new Date(last) }));
}

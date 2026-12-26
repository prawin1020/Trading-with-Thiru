import type { Db } from '../db/client.ts';
import type { IsoDate } from '../market/dates.ts';

export interface TrendRow {
  symbol: string;
  name: string | null;
  industry: string | null;
  close: number;
  dma200: number;
  pctFrom52wHigh: number;
  rsi14: number;
  rsNifty6m: number | null;
  volumeVs20d: number | null;
  historyFrom: IsoDate;
}

export interface TrendScreen {
  rows: TrendRow[];
  matches: number;
  /** Stocks whose three figures are all known, out of all members. */
  tested: number;
  members: number;
}

/** Shown to the user beside the result, so that nobody has to guess what was run. */
export const TREND_QUERY = 'Price > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70';

/** Uptrend, near the high, not overbought. Written by hand until Phase 3 brings the query parser. */
export async function trendScreen(db: Db, index: string, day: IsoDate, limit = 20): Promise<TrendScreen> {
  const known = await db.$queryRaw<(TrendRow & { matches: bigint })[]>`
    SELECT i.symbol, s.name, s.industry, i.close, i.dma_200 AS dma200, i.pct_from_52w_high AS pctFrom52wHigh, i.rsi_14 AS rsi14,
      i.rs_nifty_6m AS rsNifty6m, i.volume_vs_20d AS volumeVs20d, i.history_from AS historyFrom,
      i.close > i.dma_200 AND i.pct_from_52w_high > -5 AND i.rsi_14 BETWEEN 50 AND 70 AS matches
    FROM indicators i
    JOIN symbols s ON s.symbol = i.symbol
    JOIN constituent_membership m ON m.symbol = i.symbol AND m.valid_to IS NULL
    JOIN indices x ON x.id = m.index_id AND x.name = ${index}
    WHERE i.date = ${day} AND i.dma_200 IS NOT NULL AND i.pct_from_52w_high IS NOT NULL AND i.rsi_14 IS NOT NULL
    ORDER BY i.pct_from_52w_high DESC`;
  const matching = known.filter((row) => Number(row.matches) === 1).map(({ matches: _, ...row }) => row);
  return {
    rows: matching.slice(0, limit),
    matches: matching.length,
    tested: known.length,
    members: await db.constituentMembership.count({ where: { index: { name: index }, validTo: null } }),
  };
}

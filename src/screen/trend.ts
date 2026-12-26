import type { Db } from '../db/client.ts';
import type { IsoDate } from '../market/dates.ts';
import { whyNoFigures, type LeftOut } from './members.ts';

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
  /** Stocks whose three figures are all known. */
  tested: number;
  untested: LeftOut[];
}

/** Shown to the user beside the result, so that nobody has to guess what was run. */
export const TREND_QUERY = 'Price > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70';

/** Uptrend, near the high, not overbought. Written by hand until Phase 3 brings the query parser. */
export async function trendScreen(db: Db, index: string, day: IsoDate, limit = 20): Promise<TrendScreen> {
  const members = await db.$queryRaw<Member[]>`
    SELECT s.symbol, s.name, s.industry, i.close, i.dma_200 AS dma200, i.pct_from_52w_high AS pctFrom52wHigh, i.rsi_14 AS rsi14,
      i.rs_nifty_6m AS rsNifty6m, i.volume_vs_20d AS volumeVs20d, i.history_from AS historyFrom, i.unadjusted_fields AS unadjustedFields,
      i.close > i.dma_200 AND i.pct_from_52w_high > -5 AND i.rsi_14 BETWEEN 50 AND 70 AS matches
    FROM constituent_membership m
    JOIN indices x ON x.id = m.index_id AND x.name = ${index}
    JOIN symbols s ON s.symbol = m.symbol
    LEFT JOIN indicators i ON i.symbol = m.symbol AND i.date = ${day}
    WHERE m.valid_to IS NULL
    ORDER BY i.pct_from_52w_high DESC, s.symbol`;
  const why = await whyNoFigures(db, day);

  const tested = members.filter(isTested);
  const matching = tested.filter((row) => Number(row.matches) === 1);
  return {
    rows: matching.slice(0, limit).map(({ matches: _, unadjustedFields: __, ...row }) => row),
    matches: matching.length,
    tested: tested.length,
    untested: members.filter((row) => !isTested(row)).map((row) => ({ name: row.symbol, reason: whyUntested(row) ?? why(row.symbol) })),
  };
}

type Member = { [K in keyof TrendRow]: K extends 'symbol' ? string : TrendRow[K] | null } & { unadjustedFields: string | null; matches: bigint | null };

const isTested = (row: Member): row is Member & TrendRow => row.dma200 !== null && row.pctFrom52wHigh !== null && row.rsi14 !== null;

function whyUntested(row: Member): string | undefined {
  if (row.close === null) return undefined; // It has no figures at all.
  return /dma_200|pct_from_52w_high|rsi_14/.test(row.unadjustedFields ?? '') ? 'UNADJUSTED, after a demerger or a similar event' : 'fewer than 200 days of prices';
}

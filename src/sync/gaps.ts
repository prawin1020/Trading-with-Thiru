import { BENCHMARK } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { Prisma } from '../db/generated/client.ts';
import type { IsoDate } from '../market/dates.ts';
import { syncConfig } from './config.ts';

/** A day on which a share opened far from its last close. It may have been a split. */
export interface Gap {
  symbol: string;
  date: IsoDate;
  /** From close to open, in %. */
  gap: number;
  /** The last request for this stock failed. */
  failed: boolean;
}

/**
 * Suspicious gaps are measured against the market's own. When the Nifty 50 opened
 * 4.9% higher on 3 February 2026, a third of all stocks did so by 5% or more, and
 * a small bonus issue would have gone unseen.
 *
 * `unchecked` keeps those since the stock's corporate actions were last fetched.
 */
export async function suspiciousGaps(db: Db, { unchecked = false } = {}): Promise<Gap[]> {
  const rows = await db.$queryRaw<(Omit<Gap, 'failed'> & { failed: bigint })[]>`
    SELECT symbol, date, (opening / before - 1) * 100 AS gap, failed FROM (
      SELECT b.symbol, b.date, s.error IS NOT NULL AS failed,
        CASE WHEN b.open > 0 THEN b.open ELSE b.close END AS opening,
        coalesce(b.prev_close, (SELECT p.close FROM daily_bars p WHERE p.symbol = b.symbol AND p.date < b.date ORDER BY p.date DESC LIMIT 1)) AS before,
        coalesce(m.open * (1 + m.pct_change / 100) / m.close, 1) AS market
      FROM sync_state s
      JOIN daily_bars b ON b.symbol = s.name ${unchecked ? Prisma.sql`AND b.date > s.actions_to` : Prisma.empty}
      LEFT JOIN index_bars m ON m.date = b.date AND m.index_id = (SELECT id FROM indices WHERE name = ${BENCHMARK})
      WHERE s.kind = 'stock'
    ) WHERE before > 0 AND abs(opening / before / market - 1) * 100 >= ${syncConfig.suspiciousGapPct}
    ORDER BY symbol, date`;
  return rows.map((row) => ({ ...row, failed: Number(row.failed) === 1 }));
}

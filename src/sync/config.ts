import * as z from 'zod';
import raw from '../../config/sync.json' with { type: 'json' };
import { BENCHMARK } from '../db/calendar.ts';
import { RESEARCH_SECTORS } from '../market/sectors.ts';

const schema = z.strictObject({
  /** Requests to NSE a day, everything but the backfill together. */
  dailyCallBudget: z.int().positive(),
  /** The same for a run that finds a missed trading day, and only for that run. See catch-up.ts. */
  catchUpCallBudget: z.int().positive(),
  /** NSE blocked us in December 2026 after about 180 calls in under four minutes, so this must not go below 3. */
  secondsBetweenCalls: z.number().min(3),
  /** How far back the first load goes. */
  backfillMonths: z.int().min(1).max(60),
  /** Loaded in this order, each adding what the ones before it lack. Stocks that only a sector list has come last. */
  tiers: z.array(z.string()).nonempty(),
  /** Indices whose history is loaded besides the sectors'. The nightly update stores all of NSE's indices anyway. */
  marketIndices: z.array(z.string()).nonempty(),
  /** A stock that opens this far from its last close, beyond the market's own move, has its corporate actions checked the same night. */
  suspiciousGapPct: z.number().positive(),
  /** Corporate actions NSE added without a visible price gap are found by asking about this many stocks a night, in turn. */
  actionRefreshesPerDay: z.int().nonnegative(),
});

export const syncConfig = schema.parse(raw);

/** After this many, the fault lies with the source or the app. An index list can hold a handful of placeholder symbols in a row. */
export const MAX_FAILURES_IN_A_ROW = 10;

export const MIN_CALL_INTERVAL_MS = syncConfig.secondsBetweenCalls * 1_000;

/** The benchmark comes first, because every stock's figures need it. */
export const indicesWithHistory: string[] = [...new Set([BENCHMARK, ...syncConfig.marketIndices, ...RESEARCH_SECTORS])];

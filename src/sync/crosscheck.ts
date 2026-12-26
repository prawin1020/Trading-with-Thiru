import type { Db } from '../db/client.ts';
import { addMonths, type IsoDate } from '../market/dates.ts';
import type { LiveRange, NseApi } from '../market/nse-api.ts';
import { RESEARCH_SECTORS } from '../market/sectors.ts';
import { yearRange } from '../market/stats.ts';
import { isOutage } from '../mcp/connection.ts';
import { AccessDeniedError, BudgetExhaustedError } from '../mcp/polite-fetch.ts';
import { recordIssues, type Issue } from './store.ts';

/** Where the live feed's name is not simply the end-of-day one in capitals. Matched by value on 24 December 2026. */
const LIVE_NAMES: Record<string, string> = {
  'Nifty Consumer Durables': 'NIFTY CONSR DURBL',
  'Nifty Financial Services': 'NIFTY FIN SERVICE',
  'Nifty Financial Services 25/50': 'NIFTY FINSRV25 50',
  'Nifty Financial Services Ex-Bank': 'NIFTY FINSEREXBNK',
  'Nifty Healthcare Index': 'NIFTY HEALTHCARE',
  'Nifty MidSmall Financial Services': 'NIFTY MS FIN SERV',
  'Nifty MidSmall Healthcare': 'NIFTY MIDSML HLTH',
  'Nifty MidSmall IT & Telecom': 'NIFTY MS IT TELCM',
  'Nifty Oil & Gas': 'NIFTY OIL AND GAS',
  'Nifty Private Bank': 'NIFTY PVT BANK',
  'Nifty500 Healthcare': 'NIFTY500 HEALTH',
};

export interface Crosscheck {
  indices: string[];
  stocks: string[];
  disagreements: Issue[];
  /** What could not be compared, because NSE's answer made no sense. */
  failures: { what: string; reason: string }[];
}

/**
 * Compares the 52-week ranges worked out from daily bars with those in NSE's
 * live feed. Every difference is logged, and the daily bars stay in use.
 */
export async function crosscheck(db: Db, api: NseApi, day: IsoDate): Promise<Crosscheck> {
  const result: Crosscheck = { indices: [], stocks: [], disagreements: [], failures: [] };
  const compare = (compared: string[], subject: string, own: { high: number; low: number }, live: LiveRange | undefined) => {
    // Once the market has opened, the live range includes a day that the daily bars do not have yet.
    if (live?.day !== day) return;
    compared.push(subject);
    const differences = (['high', 'low'] as const).flatMap((side) => {
      const theirs = live[side];
      return theirs === undefined || agree(own[side], theirs) ? [] : [`52-week ${side}: ${own[side].toFixed(2)} from daily bars, ${theirs.toFixed(2)} live`];
    });
    if (differences.length > 0) result.disagreements.push({ kind: 'live feed disagrees', subject, date: day, detail: differences.join('; ') });
  };
  const attempt = async (what: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      if (error instanceof AccessDeniedError || error instanceof BudgetExhaustedError || isOutage(error)) throw error;
      result.failures.push({ what, reason: (error as Error).message });
    }
  };

  try {
    for (const name of RESEARCH_SECTORS) {
      const bars = await db.indexBar.findMany({ where: { index: { name }, date: { gte: addMonths(day, -12), lte: day } }, orderBy: { date: 'asc' } });
      const complete = bars.flatMap(({ date, high, low }) => (high === null || low === null ? [] : [{ date, high, low }]));
      if (complete.length === 0) continue;
      await attempt(name, async () => compare(result.indices, name, yearRange(complete), await api.liveIndexRange(LIVE_NAMES[name] ?? name.toUpperCase())));
    }
    const stocks = await db.indicator.findMany({ where: { date: day, high52w: { not: null } }, select: { symbol: true, high52w: true, low52w: true }, orderBy: { symbol: 'asc' } });
    for (const [letter, own] of Map.groupBy(stocks, (stock) => stock.symbol[0]!)) {
      await attempt(`stocks starting with ${letter}`, async () => {
        const live = await api.liveStockRanges(letter);
        for (const { symbol, high52w, low52w } of own) compare(result.stocks, symbol, { high: high52w!, low: low52w! }, live.get(symbol));
      });
    }
  } finally {
    // Also after a refusal halfway, so that what was found is not lost.
    await db.$transaction([
      db.dataIssue.deleteMany({ where: { kind: 'live feed disagrees', subject: { in: [...result.indices, ...result.stocks] } } }),
      ...recordIssues(db, result.disagreements),
    ]);
  }
  return result;
}

/** Within a tick or a thousandth, which covers the rounding of adjusted prices. */
const agree = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.05, b / 1_000) + 1e-9;

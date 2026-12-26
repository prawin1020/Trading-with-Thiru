import { BENCHMARK } from '../db/calendar.ts';
import type { Db } from '../db/client.ts';
import { adjustForSplits, findBreaks, openingGapPct, type Bar, type Break } from '../market/adjust.ts';
import type { IsoDate } from '../market/dates.ts';
import { computeIndicators } from '../market/indicators.ts';
import { syncConfig } from './config.ts';
import { recordIssues, type Issue } from './store.ts';

/**
 * Works out price adjustments and indicators from the raw bars. It reads and
 * writes only the database, so it can be repeated at any time.
 *
 * A stock is left without indicators for the latest day, and so out of every
 * screen, while days are missing from its history or its corporate actions have
 * never been fetched.
 */
export async function derive(db: Db, symbols: string[]): Promise<{ upToDate: number }> {
  const benchmark = await db.indexBar.findMany({ where: { index: { name: BENCHMARK } }, orderBy: { date: 'asc' }, select: { date: true, close: true } });
  let upToDate = 0;
  for (const symbol of symbols) if (await deriveOne(db, symbol, benchmark)) upToDate++;
  return { upToDate };
}

async function deriveOne(db: Db, symbol: string, benchmark: { date: IsoDate; close: number }[]): Promise<boolean> {
  const state = await db.syncState.findUnique({ where: { kind_name: { kind: 'stock', name: symbol } } });
  if (!state?.actionsFrom || !state.actionsTo || !state.coveredTo) return false;

  const raw = await db.dailyBar.findMany({ where: { symbol }, orderBy: { date: 'asc' } });
  const last = raw.at(-1);
  if (!last || last.date > state.coveredTo) return false; // A bar beyond the covered range means days before it are missing.

  const actions = await db.corporateAction.findMany({ where: { symbol }, orderBy: { exDate: 'asc' } });
  const events = actions.map(({ exDate, actionType, purpose, factor }) => ({ exDate, actionType, purpose, adjustmentFactor: factor }));
  const { bars, applied, ignored } = adjustForSplits(raw.map(toBar), events);
  const breaks = merged(findBreaks(bars, events), uncheckedGaps(bars, state.actionsTo)).filter((b) => b.date > bars[0]!.date && b.date <= last.date);

  const adjustments = [
    ...withCumulativeFactors(applied).map((a) => ({ symbol, exDate: a.exDate, status: 'applied', factor: a.factor, cumulativeFactor: a.cumulativeFactor, reason: a.reason })),
    ...merged(ignored.map((a) => ({ date: a.exDate, reason: `${a.purpose} (factor ${a.adjustmentFactor})` }))).map((a) => ({ symbol, exDate: a.date, status: 'ignored', reason: a.reason })),
    ...breaks.map((b) => ({ symbol, exDate: b.date, status: 'unadjusted', reason: b.reason })),
  ];
  const issues: Issue[] = [
    ...adjustments.filter((a) => a.status === 'ignored').map((a): Issue => ({ kind: 'factor not applied', subject: symbol, date: a.exDate, detail: `${a.reason}: the price did not move by it` })),
    ...adjustments.filter((a) => a.status === 'unadjusted').map((a): Issue => ({ kind: 'unadjusted', subject: symbol, date: a.exDate, detail: a.reason })),
  ];

  // On an ex-date the source's previous close is still on the old share count.
  const factorToday = applied.find((a) => a.exDate === last.date)?.factor ?? 1;
  const indicators = computeIndicators({ bars, breaks, prevClose: last.prevClose === null ? null : last.prevClose * factorToday, benchmark });

  await db.$transaction([
    db.priceAdjustment.deleteMany({ where: { symbol } }),
    db.priceAdjustment.createMany({ data: adjustments }),
    db.dataIssue.deleteMany({ where: { subject: symbol, kind: { in: ['factor not applied', 'unadjusted'] } } }),
    ...recordIssues(db, issues),
    db.indicator.upsert({ where: { symbol_date: { symbol, date: last.date } }, create: { symbol, ...indicators }, update: indicators }),
  ]);
  return last.date === benchmark.at(-1)?.date;
}

const toBar = ({ date, open, high, low, close, volume }: Bar): Bar => ({ date, open, high, low, close, volume });

/** A split shows as a gap, so a large one stays suspect until the corporate actions have been fetched again. */
function uncheckedGaps(bars: Bar[], actionsCheckedTo: IsoDate): Break[] {
  return bars.flatMap((bar, i) => {
    if (i === 0 || bar.date <= actionsCheckedTo) return [];
    const gap = openingGapPct(bar, bars[i - 1]!.close);
    if (Math.abs(gap) < syncConfig.suspiciousGapPct) return [];
    return [{ date: bar.date, reason: `${gap.toFixed(1)}% opening gap not yet checked against corporate actions` }];
  });
}

function withCumulativeFactors<T extends { exDate: IsoDate; factor: number }>(applied: T[]): (T & { cumulativeFactor: number })[] {
  let cumulativeFactor = 1;
  return applied
    .toSorted((a, b) => (a.exDate > b.exDate ? -1 : 1))
    .map((event) => ({ ...event, cumulativeFactor: (cumulativeFactor *= event.factor) }));
}

/** One entry a day, oldest first. Two events can share an ex-date, and an entry in `overrides` replaces them. */
function merged(breaks: Break[], overrides: Break[] = []): Break[] {
  const days = new Map([...Map.groupBy(breaks, (b) => b.date)].map(([date, same]) => [date, same.map((b) => b.reason).join('; ')]));
  for (const { date, reason } of overrides) days.set(date, reason);
  return [...days].map(([date, reason]) => ({ date, reason })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

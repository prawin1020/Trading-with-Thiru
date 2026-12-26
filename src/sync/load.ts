import type { Db } from '../db/client.ts';
import { addDays, addMonths, type IsoDate } from '../market/dates.ts';
import { NoDataError, type PriceProvider } from '../providers/price-provider.ts';
import { nextChunk, type Span } from './plan.ts';
import { extendCoverage, saveActions, saveIndexBars, saveStockBars } from './store.ts';

export type Kind = 'stock' | 'index';

/** NSE loads shares and indices separately. This is the newest day that has both. */
export async function newestCompleteDay(provider: PriceProvider): Promise<IsoDate> {
  const { to } = await provider.available();
  return (await provider.indexDay(to))[0]?.date ?? to;
}

/** Asks for whatever is missing between the goal's two days, and saves after every reply. */
export async function loadHistory(db: Db, provider: PriceProvider, kind: Kind, name: string, goal: Span, signal?: AbortSignal): Promise<void> {
  const months = kind === 'stock' ? provider.limits.stockHistoryMonths : provider.limits.indexHistoryMonths;
  let asked: IsoDate | undefined;
  for (;;) {
    const state = await db.syncState.findUnique({ where: { kind_name: { kind, name } } });
    const end = nextChunk(state, goal, months);
    if (!end) return;
    signal?.throwIfAborted();
    if (end === asked) throw new Error(`The history up to ${end} does not join up with what is stored`); // Or it would ask forever.
    asked = end;
    try {
      if (kind === 'stock') {
        const chunk = await provider.stockHistory(name, end);
        await saveStockBars(db, name, chunk, provider.name, { from: chunk.from, to: end });
      } else {
        const chunk = await provider.indexHistory(name, end);
        await saveIndexBars(db, chunk.bars, provider.name, { from: chunk.from, to: end });
      }
    } catch (error) {
      const beforeKnownDays = state?.coveredFrom && end < state.coveredFrom;
      if (!(error instanceof NoDataError && beforeKnownDays)) throw error;
      await confirmStart(db, provider, kind, name, state.coveredFrom!, end);
      await extendCoverage(db, kind, name, { from: state.coveredFrom!, to: state.coveredFrom!, atStart: true });
    }
  }
}

/**
 * "No data" normally means that the listing was later, but a source with a fault
 * says the same, and believing it would cut the history short for good. So
 * either the first bar must show the listing, or the source must still have
 * something from then for another name.
 */
async function confirmStart(db: Db, provider: PriceProvider, kind: Kind, name: string, coveredFrom: IsoDate, end: IsoDate): Promise<void> {
  const firstWeek = { lte: addDays(coveredFrom, 7) };
  const lastWeekBefore = { gte: addDays(end, -7), lte: end };
  const [earlyBar, other] =
    kind === 'stock'
      ? [
          await db.dailyBar.findFirst({ where: { symbol: name, date: firstWeek } }),
          (await db.dailyBar.findFirst({ where: { symbol: { not: name }, date: lastWeekBefore } }))?.symbol,
        ]
      : [
          await db.indexBar.findFirst({ where: { index: { name }, date: firstWeek } }),
          (await db.indexBar.findFirst({ where: { index: { name: { not: name } }, date: lastWeekBefore }, include: { index: true } }))?.index.name,
        ];
  if (!earlyBar) return;
  if (other) {
    try {
      await (kind === 'stock' ? provider.stockHistory(other, end) : provider.indexHistory(other, end));
      return;
    } catch (error) {
      if (!(error instanceof NoDataError)) throw error;
    }
  }
  throw new Error(`The source has nothing before ${coveredFrom}, and nothing shows that this was the first day`);
}

/** One call covers all five years, so the whole list is renewed every time. */
export async function loadActions(db: Db, provider: PriceProvider, symbol: string, to: IsoDate): Promise<void> {
  const span = { from: addMonths(to, -60), to };
  await saveActions(db, symbol, await provider.corporateActions(symbol, span.from, span.to), span);
}

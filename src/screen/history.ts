import type { Queries } from '../db/client.ts';
import type { CorporateAction, PriceAdjustment, Stock } from '../db/generated/client.ts';
import { addDays, type IsoDate } from '../market/dates.ts';

export interface PricePoint {
  date: IsoDate;
  close: number;
  /** Null where the history before that day is too short, or broken by a demerger or an unexplained jump. */
  dma50: number | null;
  dma200: number | null;
}

export interface StockHistory {
  stock: Stock;
  /** Every price the database holds begins here. Null for a stock without prices. */
  historyFrom: IsoDate | null;
  /** The day of its newest price. */
  asOf: IsoDate | null;
  /** On today's share count, oldest first. */
  prices: PricePoint[];
  /** What NSE announced in the same time. */
  actions: CorporateAction[];
  /** What was done about it: `applied`, `ignored` or `unadjusted`. */
  adjustments: PriceAdjustment[];
}

/** What a corporate action means for the prices before it, in words. */
export function describeAdjustment({ status, exDate, factor, reason }: Pick<PriceAdjustment, 'status' | 'exDate' | 'factor' | 'reason'>): string {
  if (status === 'applied') return `ADJUSTED: ${reason} on ${exDate}. Earlier prices are multiplied by ${Number(factor!.toFixed(4))}, so they compare with today's`;
  if (status === 'ignored') return `NOT ADJUSTED: ${reason} on ${exDate}, because the price did not move by it`;
  return `UNADJUSTED: ${reason} on ${exDate}. Earlier prices do not compare with later ones`;
}

/** The prices of the last `days` calendar days up to the stock's newest one. Undefined for a symbol that is not in the database. */
export async function stockHistory(db: Queries, symbol: string, days: number): Promise<StockHistory | undefined> {
  const stock = await db.stock.findUnique({ where: { symbol } });
  if (!stock) return undefined;
  const bars = await db.$queryRaw<{ date: IsoDate; close: number }[]>`SELECT date, close FROM adjusted_bars WHERE symbol = ${symbol} ORDER BY date`;
  const asOf = bars.at(-1)?.date ?? null;
  if (asOf === null) return { stock, historyFrom: null, asOf, prices: [], actions: [], adjustments: [] };

  const start = addDays(asOf, -days);
  const inRange = { where: { symbol, exDate: { gt: start, lte: asOf } }, orderBy: { exDate: 'asc' as const } };
  const adjustments = await db.priceAdjustment.findMany({ where: { symbol }, orderBy: { exDate: 'asc' } });
  const breaks = adjustments.filter(({ status }) => status === 'unadjusted').map(({ exDate }) => exDate);
  const [dma50, dma200] = [averages(bars, 50, breaks), averages(bars, 200, breaks)];
  return {
    stock,
    historyFrom: bars[0]!.date,
    asOf,
    prices: bars.map((bar, i) => ({ ...bar, dma50: dma50[i]!, dma200: dma200[i]! })).filter(({ date }) => date >= start),
    actions: await db.corporateAction.findMany(inRange),
    adjustments: adjustments.filter(({ exDate }) => exDate > start && exDate <= asOf),
  };
}

/** For each bar the mean of the last `days` closes, as `movingAverage` in market/stats.ts gives it for the newest one. */
function averages(bars: { date: IsoDate; close: number }[], days: number, breaks: IsoDate[]): (number | null)[] {
  let sum = 0;
  return bars.map(({ date, close }, i) => {
    sum += close - (bars[i - days]?.close ?? 0);
    const first = bars[i - days + 1];
    return !first || breaks.some((day) => day > first.date && day <= date) ? null : sum / days;
  });
}

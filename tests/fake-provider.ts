import type { CorporateAction } from '../src/market/adjust.ts';
import { addDays, addMonths, type IsoDate } from '../src/market/dates.ts';
import { NoDataError, type IndexBar, type PriceProvider, type RawBar } from '../src/providers/price-provider.ts';
import { rawBar } from './test-database.ts';

export interface Market {
  /** The newest day the source has loaded. Tests move it forward. */
  today: IsoDate;
  stocks: Record<string, RawBar[]>;
  indices: Record<string, IndexBar[]>;
  actions: Record<string, CorporateAction[]>;
}

/** A price source over prepared bars, with NSE's limits and its way of saying that there is nothing. */
export function fakeProvider(market: Market, limits: Partial<PriceProvider['limits']> = {}) {
  const calls: string[] = [];
  /** Runs before each answer. Throw here to make the call fail. */
  const hooks = { before: (_call: string, _count: number): void => {} };
  const answer = async <T>(call: string, reply: () => T): Promise<T> => {
    calls.push(call);
    hooks.before(call, calls.length);
    return reply();
  };
  const upToToday = <B extends { date: IsoDate }>(bars: B[]) => bars.filter((bar) => bar.date <= market.today);
  const chunk = <B extends { date: IsoDate }>(name: string, all: B[] | undefined, to: IsoDate, months: number) => {
    const from = addMonths(to, -months);
    const bars = upToToday(all ?? []).filter((bar) => bar.date >= from && bar.date <= to);
    if (bars.length === 0) throw new NoDataError(`No data for ${name} up to ${to}`);
    return { bars, from };
  };
  const provider: PriceProvider = {
    name: 'fake',
    limits: { quotesPerCall: 50, stockHistoryMonths: 3, indexHistoryMonths: 12, ...limits },
    available: () => answer('available', () => ({ from: '2021-12-27', to: market.today })),
    latestBars: (symbols) =>
      answer(`quotes ${symbols.length}`, () => new Map(symbols.flatMap((symbol) => {
        const last = upToToday(market.stocks[symbol] ?? []).at(-1);
        return last ? [[symbol, last] as const] : [];
      }))),
    stockHistory: (symbol, to) => answer(`history ${symbol} ${to}`, () => chunk(symbol, market.stocks[symbol], to, 3)),
    indexDay: (date) =>
      answer(`index day ${date}`, () => {
        const all = Object.values(market.indices).map((bars) => upToToday(bars).filter((bar) => bar.date <= date).at(-1)).filter((bar) => bar !== undefined);
        const newest = all.map((bar) => bar.date).sort().at(-1);
        return all.filter((bar) => bar.date === newest);
      }),
    indexHistory: (index, to) => answer(`index ${index} ${to}`, () => chunk(index, market.indices[index], to, 12)),
    corporateActions: (symbol, from, to) =>
      answer(`actions ${symbol}`, () => (market.actions[symbol] ?? []).filter((action) => action.exDate >= from && action.exDate <= to)),
  };
  return { provider, calls, hooks };
}

/** Monday to Friday, without holidays. */
export function weekdays(from: IsoDate, to: IsoDate): IsoDate[] {
  const days: IsoDate[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) if (![0, 6].includes(new Date(day).getUTCDay())) days.push(day);
  return days;
}

/** Bars whose previous close is the close before, as on a real exchange. */
export function stockBars(days: IsoDate[], closeOn: (day: IsoDate, i: number) => number, volume = 1_000): RawBar[] {
  return days.map((day, i) => rawBar(day, closeOn(day, i), { prevClose: closeOn(days[i - 1] ?? day, Math.max(i - 1, 0)), volume }));
}

export function indexBars(index: string, days: IsoDate[], closeOn: (day: IsoDate, i: number) => number): IndexBar[] {
  return days.map((date, i) => {
    const close = closeOn(date, i);
    return { index, date, open: close, high: close, low: close, close, pctChange: 0, volume: null, turnoverCr: null, pe: null, pb: null, dividendYield: null };
  });
}

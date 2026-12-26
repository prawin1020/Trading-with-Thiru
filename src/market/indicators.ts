import type { Bar, Break } from './adjust.ts';
import { addDays, addMonths, type IsoDate } from './dates.ts';
import { movingAverage, returnSince, yearRange, type Figure } from './stats.ts';

export interface Indicators {
  date: IsoDate;
  close: number;
  ret1d: number | null;
  ret1w: number | null;
  ret1m: number | null;
  ret3m: number | null;
  ret6m: number | null;
  retYtd: number | null;
  ret1y: number | null;
  ret3y: number | null;
  ret5y: number | null;
  dma20: number | null;
  dma50: number | null;
  dma100: number | null;
  dma200: number | null;
  ema20: number | null;
  ema50: number | null;
  rsi14: number | null;
  atr14: number | null;
  volatility30d: number | null;
  volumeVs20d: number | null;
  high52w: number | null;
  high52wOn: IsoDate | null;
  low52w: number | null;
  low52wOn: IsoDate | null;
  pctFrom52wHigh: number | null;
  pctFrom52wLow: number | null;
  rsNifty3m: number | null;
  rsNifty6m: number | null;
  dma50Over200Cross: Cross | null;
  ema20Over50Cross: Cross | null;
  priceOver200Cross: Cross | null;
  goldenCrossOn: IsoDate | null;
  deathCrossOn: IsoDate | null;
  historyFrom: IsoDate;
  unadjustedFields: string | null;
  unadjustedReason: string | null;
}

/** 1: crossed above on the last day. -1: crossed below. 0: neither. */
export type Cross = 1 | 0 | -1;

export interface IndicatorInput {
  /** Adjusted for splits and bonuses, oldest first. The last one is the day to describe. */
  bars: Bar[];
  /** What the adjustment could not fix, oldest first. */
  breaks: Break[];
  /** The source's own previous close for the last bar, on the same share count. */
  prevClose: number | null;
  benchmark: { date: IsoDate; close: number }[];
}

/**
 * Every figure the screens filter on, for one stock.
 *
 * A figure is null when the history is too short, or when a demerger or an
 * unexplained jump falls inside its window. In the second case it is also named
 * in `unadjustedFields`, so nothing is ever screened on a distorted number.
 */
export function computeIndicators({ bars, breaks, prevClose, benchmark }: IndicatorInput): Indicators {
  const last = bars.at(-1);
  if (!last) throw new Error('No bars to compute indicators from');

  const lastBreak = breaks.at(-1);
  // EMA, RSI and ATR carry every earlier price in them, so they start afresh after a break.
  const clean = lastBreak ? bars.filter((bar) => bar.date >= lastBreak.date) : bars;
  const closes = clean.map((bar) => bar.close);

  const unadjusted: string[] = [];
  const windowed = (column: string, figure: Figure | undefined) => {
    if (figure && figure.distortedBy.length > 0) unadjusted.push(column);
    return figure && figure.distortedBy.length === 0 ? figure.value : null;
  };
  const running = <T>(column: string, value: T | undefined, barsNeeded: number) => {
    if (value === undefined && clean.length < barsNeeded && bars.length >= barsNeeded) unadjusted.push(column);
    return value ?? null;
  };

  const since = (from: IsoDate) => returnSince(bars, from, breaks);
  const monthsAgo = (months: number) => since(addMonths(last.date, -months));
  const threeMonths = monthsAgo(3);
  const sixMonths = monthsAgo(6);
  const versusBenchmark = (column: string, own: Figure | undefined) => {
    const base = own && benchmark.findLast((day) => day.date <= own.from);
    const now = benchmark.findLast((day) => day.date <= last.date);
    const relative = own && base && now && { ...own, value: own.value - (now.close / base.close - 1) * 100 };
    return windowed(column, relative);
  };

  const range = yearRange(bars);
  const rangeIsDistorted = lastBreak !== undefined && lastBreak.date > range.from;
  if (rangeIsDistorted) unadjusted.push('high_52w', 'low_52w', 'pct_from_52w_high', 'pct_from_52w_low');

  const crosses = dmaCrosses(clean);
  const previousClose = prevClose ?? bars.at(-2)?.close;
  const brokeToday = lastBreak?.date === last.date;
  if (brokeToday && previousClose !== undefined) unadjusted.push('ret_1d');

  return {
    date: last.date,
    close: last.close,
    ret1d: brokeToday || previousClose === undefined ? null : (last.close / previousClose - 1) * 100,
    ret1w: windowed('ret_1w', since(addDays(last.date, -7))),
    ret1m: windowed('ret_1m', monthsAgo(1)),
    ret3m: windowed('ret_3m', threeMonths),
    ret6m: windowed('ret_6m', sixMonths),
    retYtd: windowed('ret_ytd', since(`${Number(last.date.slice(0, 4)) - 1}-12-31`)),
    ret1y: windowed('ret_1y', monthsAgo(12)),
    ret3y: windowed('ret_3y', monthsAgo(36)),
    ret5y: windowed('ret_5y', monthsAgo(60)),
    dma20: windowed('dma_20', movingAverage(bars, 20, breaks)),
    dma50: windowed('dma_50', movingAverage(bars, 50, breaks)),
    dma100: windowed('dma_100', movingAverage(bars, 100, breaks)),
    dma200: windowed('dma_200', movingAverage(bars, 200, breaks)),
    ema20: running('ema_20', ema(closes, 20), 20),
    ema50: running('ema_50', ema(closes, 50), 50),
    rsi14: running('rsi_14', rsi(closes, 14), 15),
    atr14: running('atr_14', atr(clean, 14), 14),
    volatility30d: running('volatility_30d', volatility(closes, 30), 31),
    volumeVs20d: windowed('volume_vs_20d', volumeRatio(bars, breaks)),
    high52w: rangeIsDistorted ? null : range.high,
    high52wOn: rangeIsDistorted ? null : range.highOn,
    low52w: rangeIsDistorted ? null : range.low,
    low52wOn: rangeIsDistorted ? null : range.lowOn,
    pctFrom52wHigh: rangeIsDistorted ? null : (last.close / range.high - 1) * 100,
    pctFrom52wLow: rangeIsDistorted ? null : (last.close / range.low - 1) * 100,
    rsNifty3m: versusBenchmark('rs_nifty_3m', threeMonths),
    rsNifty6m: versusBenchmark('rs_nifty_6m', sixMonths),
    dma50Over200Cross: running('dma_50_over_200_cross', crosses.at(-1)?.cross, 201),
    ema20Over50Cross: running('ema_20_over_50_cross', crossOf([ema(closes.slice(0, -1), 20), ema(closes, 20)], [ema(closes.slice(0, -1), 50), ema(closes, 50)]), 51),
    priceOver200Cross: running('price_over_dma_200_cross', crosses.at(-1)?.priceCross, 201),
    goldenCrossOn: crosses.findLast((day) => day.cross === 1)?.date ?? null,
    deathCrossOn: crosses.findLast((day) => day.cross === -1)?.date ?? null,
    historyFrom: bars[0]!.date,
    unadjustedFields: unadjusted.length > 0 ? unadjusted.join(',') : null,
    unadjustedReason: unadjusted.length > 0 ? `${lastBreak!.reason} on ${lastBreak!.date}` : null,
  };
}

const TRADING_DAYS_A_YEAR = 252;

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Starts from the simple average of the first `days` closes. */
export function ema(closes: number[], days: number): number | undefined {
  if (closes.length < days) return undefined;
  const weight = 2 / (days + 1);
  return closes.slice(days).reduce((average, close) => average + weight * (close - average), mean(closes.slice(0, days)));
}

/** With Wilder's smoothing, as charting sites draw it. Undefined for a price that never moved. */
export function rsi(closes: number[], days: number): number | undefined {
  if (closes.length <= days) return undefined;
  const changes = closes.slice(1).map((close, i) => close - closes[i]!);
  const gain = wilder(changes.map((change) => Math.max(change, 0)), days);
  const loss = wilder(changes.map((change) => Math.max(-change, 0)), days);
  return gain + loss === 0 ? undefined : (100 * gain) / (gain + loss);
}

/** Wilder's average true range, in rupees. The first day has no previous close, so its range is high minus low. */
export function atr(bars: Bar[], days: number): number | undefined {
  if (bars.length < days) return undefined;
  const ranges = bars.map((bar, i) => {
    const previous = bars[i - 1]?.close ?? bar.close;
    return Math.max(bar.high, previous) - Math.min(bar.low, previous);
  });
  return wilder(ranges, days);
}

/** The simple average of the first `days` values, into which each later one is blended with weight 1/days. */
function wilder(values: number[], days: number): number {
  return values.slice(days).reduce((average, value) => average + (value - average) / days, mean(values.slice(0, days)));
}

/** Annualised standard deviation of the last `days` daily returns, in %. */
export function volatility(closes: number[], days: number): number | undefined {
  if (closes.length <= days) return undefined;
  const window = closes.slice(-days - 1);
  const returns = window.slice(1).map((close, i) => close / window[i]! - 1);
  const average = mean(returns);
  const variance = returns.reduce((sum, value) => sum + (value - average) ** 2, 0) / (days - 1);
  return Math.sqrt(variance * TRADING_DAYS_A_YEAR) * 100;
}

/** The last day's volume as a multiple of its 20-day average, that day included. */
function volumeRatio(bars: Bar[], breaks: Break[]): Figure | undefined {
  const average = movingAverage(bars, 20, breaks, 'volume');
  return average && average.value > 0 ? { ...average, value: bars.at(-1)!.volume / average.value } : undefined;
}

/** For each day that has both averages, whether DMA 50 crossed DMA 200 and whether the close did. */
function dmaCrosses(bars: Bar[]): { date: IsoDate; cross: Cross; priceCross: Cross }[] {
  const sums = [0];
  for (const bar of bars) sums.push(sums.at(-1)! + bar.close);
  const average = (end: number, days: number) => (sums[end + 1]! - sums[end + 1 - days]!) / days;

  const days = [];
  for (let i = 200; i < bars.length; i++) {
    const slow: Pair = [average(i - 1, 200), average(i, 200)];
    days.push({
      date: bars[i]!.date,
      cross: crossOf([average(i - 1, 50), average(i, 50)], slow)!,
      priceCross: crossOf([bars[i - 1]!.close, bars[i]!.close], slow)!,
    });
  }
  return days;
}

/** Yesterday's value and today's. */
type Pair = [number | undefined, number | undefined];

/** Touching the slower line is not yet a cross. */
function crossOf([before, now]: Pair, [slowBefore, slowNow]: Pair): Cross | undefined {
  if (before === undefined || now === undefined || slowBefore === undefined || slowNow === undefined) return undefined;
  if (!isAbove(before, slowBefore) && isAbove(now, slowNow)) return 1;
  if (!isAbove(slowBefore, before) && isAbove(slowNow, now)) return -1;
  return 0;
}

/** By more than rounding error, or a price that never moves would seem to cross its own average. */
const isAbove = (a: number, b: number) => a - b > b * 1e-9;

import type { Bar, Break } from './adjust.ts';
import { addMonths, type IsoDate } from './dates.ts';

/** A computed figure, the first bar it depends on, and any price break inside that span. */
export interface Figure {
  value: number;
  from: IsoDate;
  distortedBy: Break[];
}

const between = (breaks: Break[], from: IsoDate) => breaks.filter((b) => b.date > from);

/** Close-to-close return from the last trading day on or before `since`: NSE's own convention. */
export function returnSince(bars: Pick<Bar, 'date' | 'close'>[], since: IsoDate, breaks: Break[]): Figure | undefined {
  const base = bars.findLast((bar) => bar.date <= since);
  const last = bars.at(-1);
  if (!base || !last) return undefined;
  return { value: (last.close / base.close - 1) * 100, from: base.date, distortedBy: between(breaks, base.date) };
}

/** Mean of the last `days` values, or undefined when the stock has not traded that long. */
export function movingAverage(bars: Bar[], days: number, breaks: Break[], field: 'close' | 'volume' = 'close'): Figure | undefined {
  if (bars.length < days) return undefined;
  const window = bars.slice(-days);
  const from = window[0]!.date;
  return { value: window.reduce((sum, bar) => sum + bar[field], 0) / days, from, distortedBy: between(breaks, from) };
}

/** Highest high and lowest low of the twelve months up to the last bar, or since the first one. NSE counts the same way for its indices. */
export function yearRange(bars: Pick<Bar, 'date' | 'high' | 'low'>[]) {
  const start = addMonths(bars.at(-1)!.date, -12);
  const year = bars.filter((bar) => bar.date >= start);
  const highest = year.reduce((best, bar) => (bar.high >= best.high ? bar : best));
  const lowest = year.reduce((best, bar) => (bar.low <= best.low ? bar : best));
  return { from: year[0]!.date, high: highest.high, highOn: highest.date, low: lowest.low, lowOn: lowest.date };
}

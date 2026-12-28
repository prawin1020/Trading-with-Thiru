import type { HistoryAnswer, IsoDate } from '../../api/types.ts';
import { formatDate } from '../format.ts';

export type Point = HistoryAnswer['prices'][number];
export type LineKey = Exclude<keyof Point, 'date'>;

/** Something that happened on a trading day. */
export interface Mark {
  date: IsoDate;
  text: string;
  /** `share count`: a split or bonus, for which earlier prices are adjusted. `break`: earlier prices do not compare with later ones. */
  kind: 'share count' | 'break' | 'dividend';
}

/** Splits, bonuses, breaks and dividends. Meetings and buybacks change no price, so they stand only in the list below the chart. */
export function marksOf({ prices, corporate_actions, adjustments }: Pick<HistoryAnswer, 'prices' | 'corporate_actions' | 'adjustments'>): Mark[] {
  const names: Record<string, string> = { BONUS: 'Bonus', SPLIT: 'Split', DIVIDEND: 'Dividend' };
  const events = [
    ...corporate_actions.flatMap(({ ex_date, type }) => (names[type] ? { ex_date, text: names[type], kind: type === 'DIVIDEND' ? ('dividend' as const) : ('share count' as const) } : [])),
    // "Demerger", or "Rights" of "Rights 2:21 @ Premium Rs 748/-".
    ...adjustments.filter(({ status }) => status === 'unadjusted').map(({ ex_date, reason }) => ({ ex_date, text: /opening gap/.test(reason) ? 'Jump' : reason.split(/[ ;/]/)[0]!, kind: 'break' as const })),
  ];
  // A stock can be suspended on the day itself. Then the next price is the first one after the event.
  const placed = events.flatMap(({ ex_date, ...event }) => {
    const day = prices.find(({ date }) => date >= ex_date)?.date;
    return day && ex_date > prices[0]!.date ? { ...event, date: day } : []; // Or it lies before the chart, or after it.
  });
  return [...Map.groupBy(placed, ({ date }) => date)]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, same]) => ({ date, text: [...new Set(same.map(({ text }) => text))].join(' + '), kind: (['break', 'share count', 'dividend'] as const).find((kind) => same.some((event) => event.kind === kind))! }));
}

/**
 * The stretches in which a line can be drawn without a gap. It ends where the
 * value is missing, and before a break in the prices: a line across a demerger
 * would look like a crash.
 */
export function stretches(prices: Point[], key: LineKey, breaks: IsoDate[]): { date: IsoDate; value: number }[][] {
  const result: { date: IsoDate; value: number }[][] = [];
  let isOpen = false;
  for (const point of prices) {
    const value = point[key];
    if (breaks.includes(point.date)) isOpen = false;
    if (value === null) isOpen = false;
    else if (isOpen) result.at(-1)!.push({ date: point.date, value });
    else {
      result.push([{ date: point.date, value }]);
      isOpen = true;
    }
  }
  return result;
}

/** Why DMA 200 is missing for a part of the chart, or undefined if it is not. */
export function aboutLongAverage({ prices, adjustments, history_from }: Pick<HistoryAnswer, 'prices' | 'adjustments' | 'history_from'>): string | undefined {
  const isMissing = prices.filter((point) => point.dma_200 === null);
  if (isMissing.length === 0) return undefined;
  const gap = adjustments.findLast(({ status }) => status === 'unadjusted');
  if (gap && isMissing.at(-1)!.date >= gap.ex_date) return `The averages are blank for as long as ${formatDate(gap.ex_date)} lies within their days, since earlier prices do not compare with later ones.`;
  const first = prices.find((point) => point.dma_200 !== null);
  const reason = `the database holds prices only from ${formatDate(history_from!)} on`;
  return first ? `DMA 200 begins on ${formatDate(first.date)}, because ${reason}.` : `DMA 200 needs 200 trading days, and ${reason}.`;
}

import type { IsoDate } from './dates.ts';

export interface Bar {
  date: IsoDate;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface CorporateAction {
  exDate: IsoDate;
  actionType: string;
  purpose: string;
  /** Multiplies prices from before the ex-date: 0.5 for a 1:1 bonus, 0.2 for a 5-for-1 split. */
  adjustmentFactor: number;
}

const isShareCountChange = (action: CorporateAction) => action.actionType === 'SPLIT' || action.actionType === 'BONUS';

/** All splits and bonuses of one ex-date together. Earlier prices are multiplied by the factor. */
export interface AppliedFactor {
  exDate: IsoDate;
  factor: number;
  reason: string;
}

/**
 * Restates raw bars on today's share count.
 *
 * NSE's factor is not taken on trust. It labels TVS Motor's 2025 bonus of
 * preference shares as an ordinary 4:1 bonus, and applying that would invent a
 * fivefold gain. Such events come back in `ignored`.
 */
export function adjustForSplits(raw: Bar[], actions: CorporateAction[]): { bars: Bar[]; applied: AppliedFactor[]; ignored: CorporateAction[] } {
  const applied: AppliedFactor[] = [];
  const ignored: CorporateAction[] = [];

  // A split and a bonus can share an ex-date, and the price then shows only their product.
  for (const [exDate, events] of Map.groupBy(actions.filter(isShareCountChange), (action) => action.exDate)) {
    const first = raw.findIndex((bar) => bar.date >= exDate);
    if (first < 1) continue; // Entirely before or after this history, so it changes nothing here.
    const factor = events.reduce((product, event) => product * exactFactor(event.adjustmentFactor), 1);
    const gap = 1 + openingGapPct(raw[first]!, raw[first - 1]!.close) / 100;
    // Is the opening price nearer to what the factor predicts than to no change at all?
    if (Math.abs(Math.log(gap / factor)) < Math.abs(Math.log(gap))) applied.push({ exDate, factor, reason: events.map((e) => e.purpose).join('; ') });
    else ignored.push(...events);
  }

  const bars = raw.map((bar) => {
    // The ex-date itself already trades at the new price.
    const factor = applied.reduce((product, event) => (bar.date < event.exDate ? product * event.factor : product), 1);
    if (factor === 1) return bar;
    return {
      date: bar.date,
      open: bar.open * factor,
      high: bar.high * factor,
      low: bar.low * factor,
      close: bar.close * factor,
      volume: bar.volume / factor,
    };
  });
  return { bars, applied, ignored };
}

/**
 * NSE rounds its factors to four decimals: 0.6667 for a 1:2 bonus. Share counts
 * change by simple fractions, so the simplest one that rounds to it is meant.
 */
export function exactFactor(factor: number): number {
  const rounded = (n: number) => Number(n.toFixed(4));
  if (rounded(factor) !== factor) return factor;
  for (let denominator = 1; ; denominator++) {
    const fraction = Math.round(factor * denominator) / denominator;
    if (rounded(fraction) === factor) return fraction;
  }
}

/** A break in the price series that no split or bonus explains, so figures spanning it are not comparable. */
export interface Break {
  date: IsoDate;
  reason: string;
}

/** Bigger than any daily price band, and rare even in stocks that have none. */
const UNEXPLAINED_GAP_PCT = 25;

/**
 * Events that do not change what a share is worth beyond an ordinary payout.
 * NSE has also written "Divdend" and "Interimdividend". A sub-division is a split.
 */
const HARMLESS = /general meeting|div(?!ision)|buy\s?-?back/i;

/** Property and infrastructure trusts. The rest of the line says where the money came from: interest, repaid loans. */
const TRUST_PAYOUT = /distribution|per unit|interest/i;

/** What joins several events in one line. The slash in "Rs 10/-" does not. */
const NEXT_EVENT = /\/(?!-)|&/;

/**
 * Demergers, rights and the like: NSE records them but gives no factor to adjust
 * by. The type it states covers only one event of a line, so the text decides.
 */
export function unadjustableActions(actions: CorporateAction[]): Break[] {
  const isHarmless = (purpose: string) => TRUST_PAYOUT.test(purpose) || purpose.split(NEXT_EVENT).every((event) => HARMLESS.test(event));
  return actions.filter((a) => !isShareCountChange(a) && !isHarmless(a.purpose)).map((a) => ({ date: a.exDate, reason: a.purpose }));
}

/** How far a stock opened from the close before, in %. A corporate action shows here; an ordinary crash happens after the open. */
export function openingGapPct(bar: Pick<Bar, 'open' | 'close'>, previousClose: number): number {
  return ((bar.open || bar.close) / previousClose - 1) * 100; // NSE sends an open of 0 on a day without an opening trade.
}

/** Everything that still distorts a series after adjustForSplits, including events NSE has no record of. */
export function findBreaks(adjusted: Bar[], actions: CorporateAction[]): Break[] {
  const known = unadjustableActions(actions);
  const breaks = [...known];
  for (let i = 1; i < adjusted.length; i++) {
    const bar = adjusted[i]!;
    const gap = openingGapPct(bar, adjusted[i - 1]!.close);
    if (Math.abs(gap) > UNEXPLAINED_GAP_PCT && !known.some((k) => k.date === bar.date)) {
      breaks.push({ date: bar.date, reason: `${gap.toFixed(1)}% opening gap with no recorded cause` });
    }
  }
  return breaks.sort((a, b) => (a.date < b.date ? -1 : 1));
}

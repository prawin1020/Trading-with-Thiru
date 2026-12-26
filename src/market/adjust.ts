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

/**
 * Restates raw bars on today's share count.
 *
 * NSE's factor is not taken on trust. It labels TVS Motor's 2025 bonus of
 * preference shares as an ordinary 4:1 bonus, and applying that would invent a
 * fivefold gain. Such events come back in `ignored`.
 */
export function adjustForSplits(raw: Bar[], actions: CorporateAction[]): { bars: Bar[]; ignored: CorporateAction[] } {
  const applied: { exDate: IsoDate; factor: number }[] = [];
  const ignored: CorporateAction[] = [];

  // A split and a bonus can share an ex-date, and the price then shows only their product.
  for (const [exDate, events] of Map.groupBy(actions.filter(isShareCountChange), (action) => action.exDate)) {
    const first = raw.findIndex((bar) => bar.date >= exDate);
    if (first < 1) continue; // Entirely before or after this history, so it changes nothing here.
    const factor = events.reduce((product, event) => product * event.adjustmentFactor, 1);
    const gap = raw[first]!.open / raw[first - 1]!.close;
    // Is the opening price nearer to what the factor predicts than to no change at all?
    if (Math.abs(Math.log(gap / factor)) < Math.abs(Math.log(gap))) applied.push({ exDate, factor });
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
  return { bars, ignored };
}

/** A break in the price series that no split or bonus explains, so figures spanning it are not comparable. */
export interface Break {
  date: IsoDate;
  reason: string;
}

/** Bigger than any daily price band, and rare even in stocks that have none. */
const SUSPICIOUS_MOVE_PCT = 25;

/** Events NSE files as OTHER that do not change what a share is worth beyond an ordinary payout. */
const HARMLESS = /general meeting|buy\s?-?back|distribution/i;

/** Demergers, rights and the like: NSE records them but gives no factor to adjust by. */
export function unadjustableActions(actions: CorporateAction[]): Break[] {
  return actions
    .filter((a) => a.actionType !== 'DIVIDEND' && !isShareCountChange(a) && !HARMLESS.test(a.purpose))
    .map((a) => ({ date: a.exDate, reason: a.purpose }));
}

/** Everything that still distorts a series after adjustForSplits, including events NSE has no record of. */
export function findBreaks(adjusted: Bar[], actions: CorporateAction[]): Break[] {
  const known = unadjustableActions(actions);
  const breaks = [...known];
  for (let i = 1; i < adjusted.length; i++) {
    const bar = adjusted[i]!;
    const movePct = (bar.close / adjusted[i - 1]!.close - 1) * 100;
    if (Math.abs(movePct) > SUSPICIOUS_MOVE_PCT && !known.some((k) => k.date === bar.date)) {
      breaks.push({ date: bar.date, reason: `${movePct.toFixed(1)}% one-day move with no recorded cause` });
    }
  }
  return breaks.sort((a, b) => (a.date < b.date ? -1 : 1));
}

import { ToolError } from '../mcp/connection.ts';
import { adjustForSplits, findBreaks, type Break, type CorporateAction } from './adjust.ts';
import { addDays, addMonths, type IsoDate } from './dates.ts';
import type { NseApi, Quote, Source, VersusIndex } from './nse-api.ts';
import { movingAverage, returnSince, type Figure } from './stats.ts';

export interface Snapshot {
  quote: Quote;
  /** The end-of-day date that every computed figure ends on. */
  date: IsoDate;
  close: number;
  fiftyTwoWeek: { pctFromHigh: number; pctFromLow: number; distortedBy: Break[] };
  returns: Record<string, Figure | undefined>;
  averages: Record<string, Figure | undefined>;
  volumeVs20DayAverage: number | undefined;
  versusNifty: VersusIndex | { unavailable: string };
  actions: CorporateAction[];
  /** Splits and bonuses whose stated factor the price contradicts, so it was not applied. */
  ignoredActions: CorporateAction[];
  /** Set when NSE has under a year of prices for this symbol: a new listing, or an old company renamed. */
  historyStart: IsoDate | undefined;
  sources: { quote: Source; history: Source; actions: Source; versusNifty?: Source };
}

/** 12 months for the longest return, plus slack so its base date falls inside the data. */
const HISTORY_MONTHS = 13;

export async function snapshot(api: NseApi, symbol: string): Promise<Snapshot> {
  // First, because this is the call that rejects an unknown symbol.
  const quote = await api.quote(symbol);
  const date = await api.latestTradingDate();
  const from = addMonths(date, -HISTORY_MONTHS);

  const actions = await api.corporateActions(symbol, from, date);
  const history = await api.history(symbol, from, date);
  const { bars, ignored } = adjustForSplits(history.data, actions.data);
  const breaks = findBreaks(bars, actions.data);
  const first = bars[0];
  const last = bars.at(-1);
  if (!first || !last) throw new Error(`NSE returned no price history for ${symbol}`);

  let versusNifty: Snapshot['versusNifty'];
  let versusSource: Source | undefined;
  try {
    const comparison = await api.versusIndex(symbol, 'Nifty 50', 12, date);
    versusNifty = comparison.data;
    versusSource = comparison.source;
  } catch (error) {
    if (!(error instanceof ToolError)) throw error;
    versusNifty = { unavailable: error.message };
  }

  const yearAgo = addMonths(last.date, -12);
  const { lastTradedPrice, fiftyTwoWeekHigh, fiftyTwoWeekLow } = quote.data;
  const averageVolume = movingAverage(bars, 20, [], 'volume');
  return {
    quote: quote.data,
    date: last.date,
    close: last.close,
    fiftyTwoWeek: {
      pctFromHigh: (lastTradedPrice / fiftyTwoWeekHigh - 1) * 100,
      pctFromLow: (lastTradedPrice / fiftyTwoWeekLow - 1) * 100,
      distortedBy: breaks.filter((b) => b.date > yearAgo),
    },
    returns: {
      '1W': returnSince(bars, addDays(last.date, -7), breaks),
      '1M': returnSince(bars, addMonths(last.date, -1), breaks),
      '3M': returnSince(bars, addMonths(last.date, -3), breaks),
      '6M': returnSince(bars, addMonths(last.date, -6), breaks),
      '1Y': returnSince(bars, yearAgo, breaks),
    },
    averages: {
      'DMA 20': movingAverage(bars, 20, breaks),
      'DMA 50': movingAverage(bars, 50, breaks),
      'DMA 200': movingAverage(bars, 200, breaks),
    },
    volumeVs20DayAverage: averageVolume && last.volume / averageVolume.value,
    versusNifty,
    actions: actions.data,
    ignoredActions: ignored,
    historyStart: first.date > yearAgo ? first.date : undefined,
    sources: {
      quote: quote.source,
      history: history.source,
      actions: actions.source,
      ...(versusSource ? { versusNifty: versusSource } : {}),
    },
  };
}

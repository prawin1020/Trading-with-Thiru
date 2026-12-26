import type { CorporateAction } from '../market/adjust.ts';
import type { IsoDate } from '../market/dates.ts';

/** One share's day exactly as the source published it. Never adjusted. */
export interface RawBar {
  date: IsoDate;
  open: number;
  high: number;
  low: number;
  close: number;
  /** The source's own figure, which stays right when its history lacks the day before. */
  prevClose: number | null;
  volume: number;
  /** Rupees. */
  turnover: number | null;
  series: string | null;
}

export interface IndexBar {
  index: string;
  date: IsoDate;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  pctChange: number | null;
  volume: number | null;
  turnoverCr: number | null;
  pe: number | null;
  pb: number | null;
  dividendYield: number | null;
}

/** One reply's worth of history, oldest first. */
export interface HistoryChunk<Bar> {
  bars: Bar[];
  /** First day the reply covers, traded or not. */
  from: IsoDate;
  /** Days on which the source sent something unusable instead of a price. */
  problems?: { date: IsoDate; detail: string }[];
}

/** The source knows nothing of this name on or before this day: a wrong symbol, or a day before its listing. */
export class NoDataError extends Error {
  override readonly name = 'NoDataError';
}

/** Nobody can be answered right now: an outage, a block, or the daily budget is used up. */
export class SourceUnavailableError extends Error {
  override readonly name = 'SourceUnavailableError';

  constructor(
    message: string,
    /** When it is worth asking again, if that is known. */
    readonly retryAt?: Date,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/**
 * Everything the sync needs from a price source. Screens read only the database,
 * so a licensed vendor or a broker's API can take NSE's place by implementing
 * this and nothing else.
 *
 * Each method costs one call per batch or chunk. That lets a job save its
 * progress between calls and work out beforehand how many it needs.
 *
 * Every method throws SourceUnavailableError when asking about something else
 * would fail too. Any other error concerns only what was asked for.
 */
export interface PriceProvider {
  /** Recorded beside every bar. */
  readonly name: string;
  readonly limits: {
    quotesPerCall: number;
    stockHistoryMonths: number;
    indexHistoryMonths: number;
  };
  /** The first and last day it has share prices for. */
  available(): Promise<{ from: IsoDate; to: IsoDate }>;
  /** Each share's latest bar. A share the source does not know is missing from the map. */
  latestBars(symbols: string[]): Promise<Map<string, RawBar>>;
  /** The chunk of history that ends on `to`. */
  stockHistory(symbol: string, to: IsoDate): Promise<HistoryChunk<RawBar>>;
  /** Every index on that day, or on the last trading day before it. */
  indexDay(date: IsoDate): Promise<IndexBar[]>;
  indexHistory(index: string, to: IsoDate): Promise<HistoryChunk<IndexBar>>;
  corporateActions(symbol: string, from: IsoDate, to: IsoDate): Promise<CorporateAction[]>;
}

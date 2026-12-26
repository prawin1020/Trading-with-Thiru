import * as z from 'zod';
import { ToolError } from '../mcp/connection.ts';
import type { NseClient, Sourced as Fetched, ToolName } from '../mcp/nse.ts';
import type { ServerId } from '../mcp/servers.ts';
import type { Bar, CorporateAction } from './adjust.ts';
import type { IsoDate } from './dates.ts';

/**
 * Where a number came from and the moment it describes. NSE's `updatedAt` is not
 * that moment: it is when NSE last refreshed its cache, so on a Saturday it shows
 * Saturday beside Friday's prices. `asOf` is absent when NSE gives no data time.
 */
export type Source = Fetched['source'] & { asOf?: string };
export type Sourced<T> = { data: T; source: Source };

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const positive = z.number().positive();

/**
 * The rows of a reply about many stocks or indices. One that cannot be read must
 * not cost the others, and is left out like a name NSE does not know. More than
 * a few mean that the format has changed, and then none can be trusted.
 */
function readableRows<T>(row: z.ZodType<T>) {
  return z.array(z.unknown()).transform((rows, context) => {
    const results = rows.map((value) => row.safeParse(value));
    const errors = results.flatMap((result) => (result.success ? [] : [result.error]));
    if (errors.length > Math.max(1, rows.length / 10)) {
      context.addIssue({ code: 'custom', message: `${errors.length} of ${rows.length} rows cannot be read. The first: ${z.prettifyError(errors[0]!)}` });
    }
    return results.flatMap((result) => (result.success ? [result.data] : []));
  });
}

const cacheStatusSchema = z.object({ cache_from: isoDate, cache_to: isoDate });

const indexValueSchema = z.object({
  indexName: z.string(),
  date: isoDate,
  close: positive,
  // About 30 indices have no open, high or low, and VIX and the leveraged ones no volume or ratios.
  open: positive.optional(),
  high: positive.optional(),
  low: positive.optional(),
  pctChange: z.number().optional(),
  volume: z.number().optional(),
  turnoverCr: z.number().optional(),
  pe: z.number().optional(),
  pb: z.number().optional(),
  divYield: z.number().optional(),
});
export type IndexValue = z.infer<typeof indexValueSchema>;

const indexSnapshotSchema = z.object({ date: isoDate, indices: readableRows(indexValueSchema) });
const indexHistorySchema = z.object({ data: z.array(indexValueSchema), next_end_date: isoDate });

const bulkQuoteSchema = z.object({
  quotes: readableRows(
    z.object({
      symbol: z.string(),
      date: isoDate,
      open: z.number(),
      high: z.number(),
      low: z.number(),
      close: positive,
      prev_close: z.number(),
      volume: z.number(),
    }),
  ),
});
export type BulkQuote = z.infer<typeof bulkQuoteSchema>['quotes'][number];

const indexPerformanceSchema = z.object({
  index: z.string(),
  date: isoDate,
  close: positive,
  returns: z.record(z.string(), z.object({ return_pct: z.number() })),
  high_low_52w: z.object({
    high: positive,
    high_date: isoDate,
    low: positive,
    low_date: isoDate,
    pct_below_high: z.number(),
    window_from: isoDate,
    complete_52_weeks: z.boolean(),
  }),
  warning: z.string().optional(),
});
export type IndexPerformance = z.infer<typeof indexPerformanceSchema>;

const quoteSchema = z.object({
  stock: z.object({
    symbol: z.string(),
    series: z.string(),
    openPrice: z.number(),
    highPrice: z.number(),
    lowPrice: z.number(),
    lastTradedPrice: positive, // NSE sends 0 when the stock has not traded.
    // Adjusted on an ex-date, unlike preClosePrice, so never derive the change from that.
    perChange: z.number(),
    volume: z.number(),
    fiftyTwoWeekHigh: positive,
    fiftyTwoWeekLow: positive,
    latestTimestamp: z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
  }),
});
export type Quote = z.infer<typeof quoteSchema>['stock'];

/** The 52-week range in NSE's live feed. The end-of-day data takes precedence over it. */
const liveIndexSchema = z.object({
  index: z.object({ timeVal: z.string(), yearHigh: positive.optional(), yearLow: positive.optional() }),
});
const liveStocksSchema = z.object({
  // The list also holds the indicative values of ETFs, which have no range.
  stocks: z.array(z.object({ symbol: z.string(), fiftyTwoWeekHigh: z.number().nullable(), fiftyTwoWeekLow: z.number().nullable(), latestTimestamp: z.string() })),
});
/** `day` is the one the live feed describes. */
export interface LiveRange {
  day: IsoDate;
  high: number | undefined;
  low: number | undefined;
}

const corporateActionsSchema = z.object({
  actions: z.array(
    z.object({ exDate: isoDate, actionType: z.string(), purpose: z.string(), adjustmentFactor: positive }),
  ),
  warning: z.string().optional(),
});

/**
 * The series a share trades in under its own price: normal, trade-for-trade and
 * non-compliant, the same three on the SME platform, REIT and InvIT. Others,
 * such as T0 (same-day settlement) and BL (block deals), are side markets.
 */
const OWN_SERIES = new Set(['EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ', 'RR', 'IV']);

const historyRowSchema = z.object({
  date: isoDate,
  series: z.string(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: positive,
  prevClose: z.number(),
  volume: z.number(),
  totalTradedValue: z.number(),
});
export type HistoryRow = z.infer<typeof historyRowSchema>;

const historySchema = z
  .object({ data: z.array(historyRowSchema), next_end_date: isoDate })
  // On rare days NSE sends a side market's row in place of the share's own: Vedanta, 15 October 2025, 2 shares traded.
  .transform(({ data, next_end_date }) => ({
    rows: data.filter((row) => OWN_SERIES.has(row.series)),
    sideMarketRows: data.filter((row) => !OWN_SERIES.has(row.series)),
    nextEndDate: next_end_date,
  }));
export type HistoryChunk = z.infer<typeof historySchema>;

const versusIndexSchema = z.object({
  date: isoDate,
  base_date: isoDate,
  stock: z.object({ return_pct: z.number() }),
  index: z.object({ index: z.string(), return_pct: z.number() }),
  outperformance_pct_points: z.number(),
  beta: z.number().optional(),
  warnings: z.array(z.string()).optional(),
});
export type VersusIndex = z.infer<typeof versusIndexSchema>;

const moversSchema = z.object({
  gainers: z.array(z.object({ symbol: z.string() })),
  losers: z.array(z.object({ symbol: z.string() })),
});

/** How often to ask whether a new day has been loaded. */
const NEW_DAY_CHECK_MS = 10 * 60_000;

/** NSE lists at most this many gainers and losers per index, so a full side means some are missing. */
const MOVERS_CAP = 20;

const LIVE_STOCKS_CAP = 500;

/** "24-Dec-2026 15:50" */
const dayOfLiveTime = (time: string): IsoDate => new Date(`${time.slice(0, 11).replaceAll('-', ' ')} UTC`).toISOString().slice(0, 10);

/** Typed access to the NSE tools the app uses. Every response is checked before anyone computes with it. */
export class NseApi {
  constructor(private readonly client: Pick<NseClient, 'call'>) {}

  /**
   * The newest day for which NSE has loaded both stock and index prices, which
   * arrive separately. Asked for a day it lacks, NSE answers for the one before,
   * and that answer would then sit in the cache as if it were the newer day's.
   */
  async latestTradingDate(): Promise<IsoDate> {
    const stocks = await this.stockDates();
    const indices = await this.request('nse-bhavcopy', 'get_index_snapshot', { date: 'today', filter: 'Nifty 50' }, indexSnapshotSchema, (d) => d.date, NEW_DAY_CHECK_MS);
    return stocks.data.to < indices.data.date ? stocks.data.to : indices.data.date;
  }

  /** The first and last day of NSE's stock prices. It keeps a rolling five years. */
  async stockDates(): Promise<Sourced<{ from: IsoDate; to: IsoDate }>> {
    const { data, source } = await this.request('nse-bhavcopy', 'get_cache_status', {}, cacheStatusSchema, (d) => d.cache_to, NEW_DAY_CHECK_MS);
    return { data: { from: data.cache_from, to: data.cache_to }, source };
  }

  /** All of NSE's indices on that day, or on the last trading day before it. */
  async indexSnapshot(date: IsoDate): Promise<Sourced<IndexValue[]>> {
    const { data, source } = await this.request('nse-bhavcopy', 'get_index_snapshot', { date, filter: '' }, indexSnapshotSchema, (d) => d.date);
    return { data: data.indices, source };
  }

  /** Twelve months, ending on `endDate`. */
  indexHistoryChunk(indexName: string, endDate: IsoDate): Promise<Sourced<{ data: IndexValue[]; next_end_date: IsoDate }>> {
    return this.request('nse-bhavcopy', 'get_index_history', { indexName, months: 12, endDate }, indexHistorySchema, (d) => d.data.at(-1)?.date);
  }

  /** The latest day of up to 50 stocks. A symbol NSE does not know is simply missing. */
  async bulkQuote(symbols: string[]): Promise<Sourced<BulkQuote[]>> {
    const { data, source } = await this.request('nse-bhavcopy', 'get_bulk_quote', { symbols }, bulkQuoteSchema, (d) => d.quotes[0]?.date);
    return { data: data.quotes, source };
  }

  /**
   * Preferred over the live feed for 52-week figures. That feed gives Nifty
   * Chemicals a high of 31,895 that no daily bar supports, and some indices none.
   */
  indexPerformance(indexName: string, date: IsoDate): Promise<Sourced<IndexPerformance>> {
    return this.request('nse-bhavcopy', 'get_index_performance', { indexName, date }, indexPerformanceSchema, (d) => d.date);
  }

  async quote(symbol: string): Promise<Sourced<Quote>> {
    const { data, source } = await this.request('cm-market', 'cm_get_stock_quote', { symbol }, quoteSchema, (d) =>
      `${d.stock.latestTimestamp.replace(' ', 'T')}+05:30`,
    );
    return { data: data.stock, source };
  }

  /** The live feed has names of its own, such as "NIFTY CONSR DURBL". */
  async liveIndexRange(liveName: string): Promise<LiveRange> {
    const { data } = await this.request('cm-market', 'cm_get_index_quote', { indexName: liveName }, liveIndexSchema, (d) => d.index.timeVal);
    const { timeVal, yearHigh, yearLow } = data.index;
    return { day: dayOfLiveTime(timeVal), high: yearHigh, low: yearLow };
  }

  /** Every share whose symbol starts with these letters. */
  async liveStockRanges(prefix: string): Promise<Map<string, LiveRange>> {
    const { data } = await this.request('cm-market', 'cm_get_equity_stocks', { limit: LIVE_STOCKS_CAP, symbolFilter: prefix }, liveStocksSchema, () => undefined);
    if (data.stocks.length >= LIVE_STOCKS_CAP) throw new Error(`NSE cut off its list of shares starting with ${prefix}`);
    return new Map(data.stocks.map((s) => [s.symbol, { day: s.latestTimestamp.slice(0, 10), high: s.fiftyTwoWeekHigh || undefined, low: s.fiftyTwoWeekLow || undefined }]));
  }

  /**
   * An empty list is ambiguous: NSE also returns one for an unknown symbol, so
   * confirm the symbol with quote() first, and for any symbol containing "&"
   * unless it is sent URL-encoded.
   */
  async corporateActions(symbol: string, from: IsoDate, to: IsoDate): Promise<Sourced<CorporateAction[]>> {
    const lookUp = (name: string) =>
      this.request('nse-bhavcopy', 'get_corporate_actions', { symbol: name, fromDate: from, toDate: to }, corporateActionsSchema, () => to);

    const encoded = encodeURIComponent(symbol);
    let result = await lookUp(encoded);
    // The plain spelling will be the one that works if NSE fixes this.
    if (encoded !== symbol && result.data.actions.length === 0) result = await lookUp(symbol);
    const { data, source } = result;
    // NSE sends a warning when the list is incomplete, which makes any adjustment built on it unsafe.
    if (data.warning) throw new ToolError(`get_corporate_actions: ${data.warning}`);
    return { data: data.actions, source };
  }

  /**
   * Raw daily bars, oldest first. NSE serves three months per call, so this walks
   * backwards. Its data leaves out weekend sessions, such as Budget Sunday 2026.
   */
  async history(symbol: string, from: IsoDate, to: IsoDate): Promise<Sourced<Bar[]>> {
    const bars: Bar[] = [];
    let source: Source | undefined;
    let endDate = to;
    while (endDate >= from) {
      let chunk;
      try {
        chunk = await this.historyChunk(symbol, endDate);
      } catch (error) {
        // Asking for dates before the listing gives the same error as an unknown symbol.
        if (source && error instanceof ToolError) break;
        throw error;
      }
      source ??= chunk.source;
      bars.unshift(...chunk.data.rows.map(({ date, open, high, low, close, volume }) => ({ date, open, high, low, close, volume })));
      if (chunk.data.nextEndDate >= endDate) break;
      endDate = chunk.data.nextEndDate;
    }
    if (!source) throw new Error(`No history requested for ${symbol}: ${from} is after ${to}`);
    return { data: bars.filter((bar) => bar.date >= from), source };
  }

  /** Three months, ending on `endDate`. */
  historyChunk(symbol: string, endDate: IsoDate): Promise<Sourced<HistoryChunk>> {
    return this.request('nse-bhavcopy', 'get_stock_history', { symbol, months: 3, endDate }, historySchema, (d) => d.rows.at(-1)?.date ?? endDate);
  }

  /** NSE's own comparison. Its stock return is already adjusted for splits and bonuses. */
  versusIndex(symbol: string, indexName: string, months: number, date: IsoDate): Promise<Sourced<VersusIndex>> {
    return this.request('nse-bhavcopy', 'get_stock_vs_index', { symbol, indexName, months, date }, versusIndexSchema, (d) => d.date);
  }

  /**
   * Bank Nifty's members, read off its gainers and losers lists. No NSE tool
   * returns index members, and no other sector index appears in these lists.
   */
  async bankNiftyMembers(): Promise<Sourced<string[]>> {
    const { data, source } = await this.request('cm-market', 'nse_get_market_movers', { indexName: 'BANKNIFTY', limit: 50 }, moversSchema, () => undefined);
    if (data.gainers.length >= MOVERS_CAP || data.losers.length >= MOVERS_CAP) {
      throw new Error('NSE truncated the Bank Nifty list, so its members cannot be read from it');
    }
    return { data: [...data.gainers, ...data.losers].map((row) => row.symbol), source };
  }

  private async request<S extends ServerId, T>(
    server: S,
    tool: ToolName<S>,
    args: Record<string, unknown>,
    schema: z.ZodType<T>,
    asOf: (data: T) => string | undefined,
    maxAgeMs?: number,
  ): Promise<Sourced<T>> {
    const { data, source } = await this.client.call(server, tool, args, maxAgeMs);
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      throw new Error(`Unexpected response from ${tool} ${JSON.stringify(args)}: ${z.prettifyError(parsed.error)}`);
    }
    const moment = asOf(parsed.data);
    return { data: parsed.data, source: moment === undefined ? source : { ...source, asOf: moment } };
  }
}

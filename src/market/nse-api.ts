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

const cacheStatusSchema = z.object({ cache_to: isoDate });
const indexSnapshotSchema = z.object({ date: isoDate });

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

const corporateActionsSchema = z.object({
  actions: z.array(
    z.object({ exDate: isoDate, actionType: z.string(), purpose: z.string(), adjustmentFactor: positive }),
  ),
  warning: z.string().optional(),
});

/** Same-day settlement and block deals: the same share, but only a sliver of its trading. */
const SIDE_MARKETS = new Set(['T0', 'BL']);

const historySchema = z.object({
  data: z
    .array(
      z.object({ date: isoDate, series: z.string(), open: z.number(), high: z.number(), low: z.number(), close: positive, volume: z.number() }),
    )
    // On rare days NSE sends a side market's row in place of the share's own: Vedanta, 15 October 2025, 2 shares traded.
    .transform((rows): Bar[] => rows.filter((row) => !SIDE_MARKETS.has(row.series)).map(({ series: _, ...bar }) => bar)),
  next_end_date: isoDate.optional(),
});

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

/** Typed access to the NSE tools the app uses. Every response is checked before anyone computes with it. */
export class NseApi {
  constructor(private readonly client: Pick<NseClient, 'call'>) {}

  /**
   * The newest day for which NSE has loaded both stock and index prices, which
   * arrive separately. Asked for a day it lacks, NSE answers for the one before,
   * and that answer would then sit in the cache as if it were the newer day's.
   */
  async latestTradingDate(): Promise<IsoDate> {
    const stocks = await this.request('nse-bhavcopy', 'get_cache_status', {}, cacheStatusSchema, (d) => d.cache_to, NEW_DAY_CHECK_MS);
    const indices = await this.request('nse-bhavcopy', 'get_index_snapshot', { date: 'today', filter: 'Nifty 50' }, indexSnapshotSchema, (d) => d.date, NEW_DAY_CHECK_MS);
    return stocks.data.cache_to < indices.data.date ? stocks.data.cache_to : indices.data.date;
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
        chunk = await this.request('nse-bhavcopy', 'get_stock_history', { symbol, months: 3, endDate }, historySchema, (d) => d.data.at(-1)?.date ?? to);
      } catch (error) {
        // Asking for dates before the listing gives the same error as an unknown symbol.
        if (source && error instanceof ToolError) break;
        throw error;
      }
      source ??= chunk.source;
      bars.unshift(...chunk.data.data);
      const next = chunk.data.next_end_date;
      if (!next || next >= endDate) break;
      endDate = next;
    }
    if (!source) throw new Error(`No history requested for ${symbol}: ${from} is after ${to}`);
    return { data: bars.filter((bar) => bar.date >= from), source };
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

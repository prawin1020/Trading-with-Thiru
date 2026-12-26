import type { CorporateAction } from '../market/adjust.ts';
import { addDays, addMonths, istDate, type IsoDate } from '../market/dates.ts';
import type { IndexValue, NseApi } from '../market/nse-api.ts';
import { isOutage, ToolError } from '../mcp/connection.ts';
import { AccessDeniedError, BudgetExhaustedError } from '../mcp/polite-fetch.ts';
import { NoDataError, SourceUnavailableError, type HistoryChunk, type IndexBar, type PriceProvider, type RawBar } from './price-provider.ts';

/** Set by NSE's tools. Known without a connection, so a plan can be made before the first call. */
export const NSE_LIMITS = { quotesPerCall: 50, stockHistoryMonths: 3, indexHistoryMonths: 12 };

/**
 * NSE's official MCP servers. Their data is for information and non-commercial
 * use, and may not be redistributed.
 */
export class NseMcpProvider implements PriceProvider {
  readonly name = 'NSE MCP';
  readonly limits = NSE_LIMITS;

  constructor(
    private readonly api: NseApi,
    private readonly now: () => number = Date.now,
  ) {}

  async available(): Promise<{ from: IsoDate; to: IsoDate }> {
    return (await ask(this.api.stockDates())).data;
  }

  async latestBars(symbols: string[]): Promise<Map<string, RawBar>> {
    const { data } = await ask(this.api.bulkQuote(symbols));
    return new Map(
      data.map(({ symbol, prev_close, date, open, high, low, close, volume }) => [
        symbol,
        { date, open, high, low, close, prevClose: prev_close || null, volume, turnover: null, series: null },
      ]),
    );
  }

  async stockHistory(symbol: string, to: IsoDate): Promise<HistoryChunk<RawBar>> {
    const { data } = await ask(this.api.historyChunk(symbol, to));
    return {
      from: startOfChunk(data.nextEndDate, to),
      bars: data.rows
        .map(({ date, open, high, low, close, prevClose, volume, totalTradedValue, series }) => ({
          date, open, high, low, close, prevClose: prevClose || null, volume, turnover: totalTradedValue, series,
        }))
        .sort((a, b) => (a.date < b.date ? -1 : 1)),
      problems: data.sideMarketRows.map((row) => ({
        date: row.date,
        detail: `NSE sent a row of series ${row.series} (${row.volume.toLocaleString('en-IN')} ${row.volume === 1 ? 'share' : 'shares'}) in place of the day's price`,
      })),
    };
  }

  async indexDay(date: IsoDate): Promise<IndexBar[]> {
    return (await ask(this.api.indexSnapshot(date))).data.map(indexBar);
  }

  /**
   * NSE holds the last two years of index values in memory. A request that ends
   * there is answered from there alone, and cut off without a word where that
   * memory begins. The older days need a request of their own.
   */
  async indexHistory(index: string, to: IsoDate): Promise<HistoryChunk<IndexBar>> {
    const { data } = await ask(this.api.indexHistoryChunk(index, to));
    const from = startOfChunk(data.next_end_date, to);
    const memoryStart = addMonths(istDate(this.now()), -24);
    return { from: from < memoryStart && memoryStart <= to ? memoryStart : from, bars: data.data.map(indexBar) };
  }

  async corporateActions(symbol: string, from: IsoDate, to: IsoDate): Promise<CorporateAction[]> {
    return (await ask(this.api.corporateActions(symbol, from, to))).data;
  }
}

function indexBar(value: IndexValue): IndexBar {
  return {
    index: value.indexName,
    date: value.date,
    open: value.open ?? null,
    high: value.high ?? null,
    low: value.low ?? null,
    close: value.close,
    pctChange: value.pctChange ?? null,
    volume: value.volume ?? null,
    turnoverCr: value.turnoverCr ?? null,
    pe: value.pe ?? null,
    pb: value.pb ?? null,
    dividendYield: value.divYield ?? null,
  };
}

/** A reply that does not go back in time would be asked for again and again. */
function startOfChunk(nextEndDate: IsoDate, to: IsoDate): IsoDate {
  if (nextEndDate >= to) throw new Error(`NSE's history up to ${to} says to continue at ${nextEndDate}, which is no earlier`);
  return addDays(nextEndDate, 1);
}

/** The wording is NSE's. No other failure may count as "no data", because the history would then be cut short for good. */
const NO_DATA = /: (Symbol not found|No data for index)/;

async function ask<T>(reply: Promise<T>): Promise<T> {
  try {
    return await reply;
  } catch (error) {
    if (error instanceof ToolError && NO_DATA.test(error.message)) throw new NoDataError(error.message);
    if (error instanceof AccessDeniedError) throw new SourceUnavailableError(error.message, error.retryAt, { cause: error });
    if (error instanceof BudgetExhaustedError) throw new SourceUnavailableError(error.message, undefined, { cause: error });
    if (isOutage(error)) throw new SourceUnavailableError(`NSE cannot be reached: ${(error as Error).message}`, undefined, { cause: error });
    throw error;
  }
}

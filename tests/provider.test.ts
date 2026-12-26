import { SdkErrorCode, SdkHttpError } from '@modelcontextprotocol/client';
import { describe, expect, it } from 'vitest';
import { ToolError } from '../src/mcp/connection.ts';
import { AccessDeniedError, BudgetExhaustedError } from '../src/mcp/polite-fetch.ts';
import { NseMcpProvider } from '../src/providers/nse-mcp-provider.ts';
import { NoDataError, SourceUnavailableError } from '../src/providers/price-provider.ts';
import { fakeNse, realResponse } from './fake-nse.ts';

const provider = (answers: Parameters<typeof fakeNse>[0]) => new NseMcpProvider(fakeNse(answers).api);
const throws = (error: Error) => () => {
  throw error;
};

describe('with replies NSE really sent', () => {
  it('reads a stock history, and which days it settles', async () => {
    const reply = { ...realResponse('get_stock_history'), next_end_date: '2026-09-26' };
    const chunk = await provider({ get_stock_history: () => reply }).stockHistory('RELIANCE', '2026-12-24');
    expect(chunk).toMatchObject({ from: '2026-09-27', problems: [] });
    expect(chunk.bars[0]).toEqual({ date: '2026-09-28', open: 1218, high: 1219.7, low: 1197, close: 1197.6, prevClose: 1226, volume: 13_602_349, turnover: 16_402_561_905.4, series: 'EQ' });
  });

  it('reads bulk quotes', async () => {
    const quotes = await provider({ get_bulk_quote: () => realResponse('get_bulk_quote') }).latestBars(['RELIANCE', 'TCS', 'NOPE']);
    expect([...quotes.keys()]).toEqual(['RELIANCE', 'TCS']);
    expect(quotes.get('TCS')).toEqual({ date: '2026-12-24', open: 2506, high: 2509.6, low: 2456.9, close: 2474.9, prevClose: 2500, volume: 2_006_973, turnover: null, series: null });
  });

  it('reads all indices of a day, also those without a day range', async () => {
    const reply = realResponse('get_index_snapshot');
    reply.indices.push({ indexName: 'Nifty Power', close: 6000, pctChange: 1, date: '2026-12-24' });
    const bars = await provider({ get_index_snapshot: () => reply }).indexDay('2026-12-24');
    expect(bars[0]).toEqual({ index: 'Nifty 50', date: '2026-12-24', open: 25490.45, high: 25496.25, low: 25253, close: 25280.4, pctChange: -0.96, volume: 201_792_784, turnoverCr: 19347.86, pe: 20.59, pb: 3.1, dividendYield: 1.35 });
    expect(bars.at(-1)).toMatchObject({ index: 'Nifty Power', open: null, high: null, low: null, close: 6000, pe: null });
  });

  it('knows from when to when NSE has prices', async () => {
    expect(await provider({ get_cache_status: () => realResponse('get_cache_status') }).available()).toEqual({ from: '2021-12-27', to: '2026-12-24' });
  });
});

it("sorts a side market's row out and reports it", async () => {
  const row = { symbol: 'VEDL', open: 480, high: 487, low: 478, close: 483, prevClose: 480, totalTradedValue: 1 };
  const data = [{ ...row, date: '2025-10-16', series: 'EQ', volume: 5_000_000 }, { ...row, date: '2025-10-15', series: 'T0', volume: 2 }, { ...row, date: '2025-10-14', series: 'EQ', volume: 6_000_000 }];
  const chunk = await provider({ get_stock_history: () => ({ data, next_end_date: '2025-07-16' }) }).stockHistory('VEDL', '2025-10-16');
  expect(chunk.bars.map((bar) => bar.date)).toEqual(['2025-10-14', '2025-10-16']);
  expect(chunk.problems).toEqual([{ date: '2025-10-15', detail: "NSE sent the row of a side market (series T0, 2 shares) in place of the day's price" }]);
});

it('refuses a reply that does not lead back in time', async () => {
  const reply = { ...realResponse('get_stock_history'), next_end_date: '2026-12-24' };
  await expect(provider({ get_stock_history: () => reply }).stockHistory('RELIANCE', '2026-12-24')).rejects.toThrow('no earlier');
});

describe('index history around the two-year edge of what NSE holds in memory', () => {
  // On 27 December 2026 NSE answered a request for 2025 with nothing before 27 December 2024, though it had those days too.
  const now = () => Date.parse('2026-12-27T02:45+05:30');
  const chunkEndingOn = (to: string, next_end_date: string) =>
    new NseMcpProvider(fakeNse({ get_index_history: () => ({ ...realResponse('get_index_history'), next_end_date }) }).api, now).indexHistory('Nifty 50', to);

  it.each([
    ['a request across the edge', '2025-12-23', '2024-12-22', '2024-12-27'],
    ['one from inside', '2026-12-24', '2025-12-23', '2025-12-24'],
    ['one from before', '2024-12-26', '2023-12-25', '2023-12-26'],
  ])('settles only the days it was given: %s', async (_case, to, nextEndDate, from) => {
    expect((await chunkEndingOn(to, nextEndDate)).from).toBe(from);
  });
});

describe('what a failure means', () => {
  const failsWith = async (error: Error) => {
    const answers = { get_stock_history: throws(error), get_index_history: throws(error) };
    return provider(answers).stockHistory('TCS', '2026-12-24').then(() => undefined, (caught: unknown) => caught);
  };

  it.each(['get_stock_history: Symbol not found', 'get_index_history: No data for index: Nifty X'])('"%s" means that there is nothing', async (message) => {
    expect(await failsWith(new ToolError(message))).toBeInstanceOf(NoDataError);
  });

  it.each(['get_stock_history: Internal error', 'get_stock_history: endDate must be YYYY-MM-DD', 'get_stock_history: '])('"%s" does not', async (message) => {
    // Taking this for "nothing" would end the stock's history here for good.
    const error = await failsWith(new ToolError(message));
    expect(error).toBeInstanceOf(ToolError);
  });

  it('passes on when NSE may be asked again after a refusal', async () => {
    const retryAt = new Date('2026-12-28T10:00:00Z');
    expect(await failsWith(new AccessDeniedError(retryAt, 0))).toMatchObject({ name: 'SourceUnavailableError', retryAt });
  });

  it.each([
    ['the budget is used up', new BudgetExhaustedError('used up')],
    ['the connection breaks', Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })],
    ['NSE is overloaded', new SdkHttpError(SdkErrorCode.ClientHttpFailedToOpenStream, 'Service unavailable', { status: 503 })],
  ])('holds everything up while %s', async (_case, error) => {
    expect(await failsWith(error)).toBeInstanceOf(SourceUnavailableError);
  });
});

import { describe, expect, it } from 'vitest';
import { dailyBars, fakeNse, realResponse, servesHistory, symbolNotFound } from './fake-nse.ts';

describe('against responses NSE really sent', () => {
  it('reads the latest trading date', async () => {
    const { api } = fakeNse({
      get_cache_status: () => realResponse('get_cache_status'),
      get_index_snapshot: () => realResponse('get_index_snapshot'),
    });
    expect(await api.latestTradingDate()).toBe('2026-12-24');
  });

  it('reads an index, dated by its trading day', async () => {
    const { api } = fakeNse({ get_index_performance: () => realResponse('get_index_performance') });
    expect(await api.indexPerformance('Nifty IT', '2026-12-24')).toMatchObject({
      data: { close: 31582.5, high_low_52w: { pct_below_high: -21.63 } },
      source: { asOf: '2026-12-24', freshness: 'EOD' },
    });
  });

  it('dates a quote by its last trade, not by when NSE refreshed its cache', async () => {
    const response = realResponse('cm_get_stock_quote');
    expect(response.updatedAt).toMatch(/^2026-12-26/);
    const { api } = fakeNse({ cm_get_stock_quote: () => response });
    expect(await api.quote('RELIANCE')).toMatchObject({
      data: { symbol: 'RELIANCE', lastTradedPrice: 1228.8, perChange: -0.5 },
      source: { asOf: '2026-12-24T16:00:28+05:30', freshness: 'DELAYED' },
    });
  });

  it('reads corporate actions, history and the index comparison', async () => {
    const { api } = fakeNse({
      get_corporate_actions: () => realResponse('get_corporate_actions'),
      get_stock_history: () => realResponse('get_stock_history'),
      get_stock_vs_index: () => realResponse('get_stock_vs_index'),
    });
    const actions = await api.corporateActions('RELIANCE', '2021-12-27', '2026-12-24');
    expect(actions.data.map((a) => a.purpose)).toEqual(['Dividend - Rs 8 Per Share', 'Demerger']);
    const history = await api.history('RELIANCE', '2026-09-28', '2026-12-24');
    expect(history.data[0]).toEqual({ date: '2026-09-28', open: 1218, high: 1219.7, low: 1197, close: 1197.6, volume: 13602349 });
    expect((await api.versusIndex('RELIANCE', 'Nifty 50', 24, '2026-12-24')).data.beta).toBe(1.037);
  });

  it('admits when NSE gives no data time', async () => {
    const { api } = fakeNse({ nse_get_market_movers: () => realResponse('nse_get_market_movers') });
    const members = await api.bankNiftyMembers();
    expect(members.data).toEqual(['SUPREME', 'TRUALT', 'SHALPAINTS', 'MASKINVEST']);
    expect(members.source.asOf).toBeUndefined();
  });
});

it.each([['2026-12-24', '2026-12-23'], ['2026-12-23', '2026-12-24']])(
  'stays on the older day while stocks are at %s and indices at %s',
  async (stocks, indices) => {
    const { api } = fakeNse({ get_cache_status: () => ({ cache_from: '2021-12-27', cache_to: stocks }), get_index_snapshot: () => ({ date: indices, indices: [] }) });
    expect(await api.latestTradingDate()).toBe('2026-12-23');
  },
);

describe('a reply about many stocks', () => {
  const quote = (symbol: string, more = {}) => ({ symbol, date: '2026-12-24', open: 1, high: 1, low: 1, close: 1, prev_close: 1, volume: 1, ...more });

  it('leaves out one that cannot be read, and keeps the others', async () => {
    const { api } = fakeNse({ get_bulk_quote: () => ({ quotes: [quote('A'), quote('B', { close: null }), quote('C')] }) });
    expect((await api.bulkQuote(['A', 'B', 'C'])).data.map((q) => q.symbol)).toEqual(['A', 'C']);
  });

  it('is refused when the format has changed', async () => {
    const { api } = fakeNse({ get_bulk_quote: () => ({ quotes: [quote('A'), quote('B', { close: '1.00' }), quote('C', { close: '1.00' })] }) });
    await expect(api.bulkQuote(['A', 'B', 'C'])).rejects.toThrow(/get_bulk_quote[^]*2 of 3 rows cannot be read[^]*close/);
  });
});

it('names the tool and the field when a response changes shape', async () => {
  const { stock } = realResponse('cm_get_stock_quote');
  const { api } = fakeNse({ cm_get_stock_quote: () => ({ stock: { ...stock, lastTradedPrice: 0 } }) });
  await expect(api.quote('RELIANCE')).rejects.toThrow(/cm_get_stock_quote \{"symbol":"RELIANCE"\}[^]*lastTradedPrice/);
});

describe('corporateActions', () => {
  const dividend = { exDate: '2026-07-03', actionType: 'DIVIDEND', purpose: 'Dividend', adjustmentFactor: 1 };
  const range = ['2026-01-01', '2026-12-24'] as const;

  it('encodes "&", because NSE finds nothing for the plain spelling', async () => {
    const { api, calls } = fakeNse({ get_corporate_actions: ({ symbol }) => ({ actions: symbol === 'M%26M' ? [dividend] : [] }) });
    expect((await api.corporateActions('M&M', ...range)).data).toEqual([dividend]);
    expect(calls).toHaveLength(1);
  });

  it('would keep working if NSE fixed that', async () => {
    const { api } = fakeNse({ get_corporate_actions: ({ symbol }) => ({ actions: symbol === 'M&M' ? [dividend] : [] }) });
    expect((await api.corporateActions('M&M', ...range)).data).toEqual([dividend]);
  });

  it('asks once about an ordinary symbol that has none', async () => {
    const { api, calls } = fakeNse({ get_corporate_actions: () => ({ actions: [] }) });
    expect((await api.corporateActions('BAJAJ-AUTO', ...range)).data).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('refuses a list that NSE says is incomplete', async () => {
    const { api } = fakeNse({ get_corporate_actions: () => ({ actions: [], warning: 'Source unavailable' }) });
    await expect(api.corporateActions('TCS', ...range)).rejects.toThrow('Source unavailable');
  });
});

describe('history', () => {
  it('joins the three-month chunks into one series, oldest first', async () => {
    const bars = dailyBars('2025-01-01', '2026-12-24', () => 100);
    const { api, calls } = fakeNse({ get_stock_history: servesHistory(bars) });
    const { data, source } = await api.history('TCS', '2025-11-24', '2026-12-24');
    expect(data).toEqual(bars.filter((bar) => bar.date >= '2025-11-24'));
    expect(source.asOf).toBe('2026-12-24');
    expect(calls).toHaveLength(5);
  });

  it('stops quietly at the listing date', async () => {
    const bars = dailyBars('2026-08-10', '2026-12-24', () => 100);
    const { api } = fakeNse({ get_stock_history: servesHistory(bars) });
    expect((await api.history('NEWCO', '2025-11-24', '2026-12-24')).data).toEqual(bars);
  });

  it('reports a symbol that has no history at all', async () => {
    const { api } = fakeNse({ get_stock_history: symbolNotFound });
    await expect(api.history('NOPE', '2025-11-24', '2026-12-24')).rejects.toThrow('Symbol not found');
  });

  it('drops a day on which NSE sent a side market in place of the share', async () => {
    // Vedanta in October 2025. The T0 row shows two shares traded, on a day that normally sees 14 million.
    const rows = [
      { date: '2025-10-14', series: 'EQ', open: 483.85, high: 489.1, low: 474.8, close: 480.05, volume: 14_181_566 },
      { date: '2025-10-17', series: 'EQ', open: 478, high: 481.1, low: 467.55, close: 474.05, volume: 5_816_016 },
      { date: '2025-10-15', series: 'T0', open: 485, high: 487, low: 485, close: 483.05, volume: 2 },
    ].map((row) => ({ ...row, prevClose: 480, totalTradedValue: 0 }));
    const { api } = fakeNse({ get_stock_history: () => ({ data: rows, next_end_date: '2025-07-16' }) });
    const { data, source } = await api.history('VEDL', '2025-10-14', '2025-10-17');
    expect(data.map((bar) => bar.volume)).toEqual([14_181_566, 5_816_016]);
    expect(source.asOf).toBe('2025-10-17');
  });

  it('takes every series a share trades in itself, and no other', async () => {
    const own = ['EQ', 'BE', 'BZ', 'SM', 'ST', 'SZ', 'RR', 'IV'];
    const others = ['T0', 'BL', 'N2']; // Same-day settlement, block deals, and a bond of the same company.
    const rows = [...own, ...others].map((series, i) => ({ date: `2026-12-${10 + i}`, series, open: 1, high: 1, low: 1, close: 1, prevClose: 1, volume: 1, totalTradedValue: 1 }));
    const { api } = fakeNse({ get_stock_history: () => ({ data: rows, next_end_date: '2026-09-23' }) });
    const { data } = await api.historyChunk('IRFC', '2026-12-24');
    expect([data.rows, data.sideMarketRows].map((part) => part.map((row) => row.series))).toEqual([own, others]);
  });

  it('does not loop when NSE repeats the same chunk', async () => {
    const bars = dailyBars('2026-12-01', '2026-12-24', () => 100);
    const { api, calls } = fakeNse({ get_stock_history: (args) => ({ ...servesHistory(bars)(args), next_end_date: '2026-12-24' }) });
    expect((await api.history('TCS', '2025-11-24', '2026-12-24')).data).toEqual(bars);
    expect(calls).toHaveLength(1);
  });
});

it('will not take a cut-off gainers list for the whole index', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ symbol: `S${i}` }));
  const { api } = fakeNse({ nse_get_market_movers: () => ({ gainers: rows, losers: [] }) });
  await expect(api.bankNiftyMembers()).rejects.toThrow('truncated');
});

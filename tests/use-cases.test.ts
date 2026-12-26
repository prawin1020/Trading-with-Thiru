import { describe, expect, it } from 'vitest';
import { findSector, SECTORS } from '../src/market/sectors.ts';
import { rankSectors } from '../src/market/sector-rank.ts';
import { snapshot } from '../src/market/snapshot.ts';
import { topStocks } from '../src/market/top-stocks.ts';
import { ToolError } from '../src/mcp/connection.ts';
import { AccessDeniedError } from '../src/mcp/polite-fetch.ts';
import { dailyBars, fakeNse, realResponse, servesHistory } from './fake-nse.ts';

const TODAY = '2026-12-24';
const loaded = { get_cache_status: () => ({ cache_to: TODAY }), get_index_snapshot: () => ({ date: TODAY }) };
const refuse = () => {
  throw new AccessDeniedError('refused');
};

const quoteFor = (symbol: string, last: number, high: number) => {
  const { stock } = realResponse('cm_get_stock_quote');
  return { stock: { ...stock, symbol, lastTradedPrice: last, fiftyTwoWeekHigh: high, fiftyTwoWeekLow: 1 } };
};
const split = { exDate: '2026-10-01', actionType: 'SPLIT', purpose: 'Rs 5 to Re 1', adjustmentFactor: 0.2 };
const demerger = { exDate: '2026-10-01', actionType: 'OTHER', purpose: 'Demerger', adjustmentFactor: 1 };
const dividend = { exDate: '2026-07-01', actionType: 'DIVIDEND', purpose: 'Dividend - Rs 8', adjustmentFactor: 1 };

describe('findSector', () => {
  it.each([['bank', 'Nifty Bank'], ['NIFTY IT', 'Nifty IT'], ['Nifty Healthcare', 'Nifty Healthcare Index'], ['oil & gas', 'Nifty Oil & Gas']])(
    '%s -> %s',
    (query, sector) => expect(findSector(query)).toBe(sector),
  );
  it('does not guess', () => expect(findSector('defence')).toBeUndefined());
});

describe('rankSectors', () => {
  const performance = (index: string, pctBelowHigh: number, { date = TODAY, complete = true } = {}) => {
    const real = realResponse('get_index_performance');
    const range = { ...real.high_low_52w, pct_below_high: pctBelowHigh, complete_52_weeks: complete };
    return { ...real, index, date, high_low_52w: range };
  };

  it('puts the sector nearest its high first', async () => {
    const { api } = fakeNse({ ...loaded, get_index_performance: ({ indexName }) => performance(indexName, -SECTORS.indexOf(indexName)) });
    const { rows, unranked } = await rankSectors(api);
    expect(rows.map((row) => row.sector)).toEqual(SECTORS);
    expect(unranked).toEqual([]);
  });

  it('leaves out a sector with old data, too little or none, and says why', async () => {
    const { api } = fakeNse({
      ...loaded,
      get_index_performance: ({ indexName }) => {
        if (indexName === 'Nifty IT') throw new ToolError('get_index_performance: Index not found');
        if (indexName === 'Nifty Auto') return performance(indexName, -1, { date: '2026-12-23' });
        return performance(indexName, -1, { complete: indexName !== 'Nifty Cement' });
      },
    });
    const { rows, unranked } = await rankSectors(api);
    expect(rows).toHaveLength(SECTORS.length - 3);
    expect(unranked).toEqual([
      { sector: 'Nifty Auto', reason: 'newest data is from 2026-12-23' },
      { sector: 'Nifty Cement', reason: 'less than 52 weeks of data, starting 2025-12-24' },
      { sector: 'Nifty IT', reason: 'get_index_performance: Index not found' },
    ]);
  });

  it('gives up when NSE refuses access, rather than ranking what is left', async () => {
    const { api, calls } = fakeNse({ ...loaded, get_index_performance: refuse });
    await expect(rankSectors(api)).rejects.toThrow(AccessDeniedError);
    expect(calls.filter((call) => call.tool === 'get_index_performance')).toHaveLength(1);
  });
});

describe('topStocks', () => {
  const bank = (actionsBySymbol: Record<string, unknown[]>) =>
    fakeNse({
      ...loaded,
      nse_get_market_movers: () => ({ gainers: [{ symbol: 'FAR' }], losers: [{ symbol: 'NEAR' }, { symbol: 'MID' }] }),
      cm_get_stock_quote: ({ symbol }) => quoteFor(symbol, { NEAR: 99, MID: 95, FAR: 50 }[symbol as string]!, 100),
      get_corporate_actions: ({ symbol }) => ({ actions: actionsBySymbol[symbol] ?? [] }),
    });

  it('is blocked, without calling NSE, where no tool lists the members', async () => {
    const { api, calls } = fakeNse({});
    await expect(topStocks(api, 'Nifty IT')).rejects.toThrow('No NSE MCP tool lists the stocks in Nifty IT');
    expect(calls).toEqual([]);
  });

  it('ranks by distance from the 52-week high and mentions splits', async () => {
    const { api } = bank({ NEAR: [split, dividend] });
    const result = await topStocks(api, 'Nifty Bank', 2);
    expect(result.memberCount).toBe(3);
    expect(result.rows.map((row) => [row.symbol, row.pctFromHigh.toFixed(2)])).toEqual([['NEAR', '-1.00'], ['MID', '-5.00']]);
    expect(result.rows[0]!.shareChanges).toEqual([split]);
  });

  it('does not rank a stock whose 52-week range spans a demerger', async () => {
    const { api } = bank({ NEAR: [demerger] });
    const { rows, unranked } = await topStocks(api, 'Nifty Bank');
    expect(rows.map((row) => row.symbol)).toEqual(['MID', 'FAR']);
    expect(unranked).toEqual([{ symbol: 'NEAR', reason: 'UNADJUSTED 52-week range: Demerger on 2026-10-01' }]);
  });
});

describe('snapshot', () => {
  const market = (actions: unknown[], from: string, closeOn: (date: string) => number) =>
    fakeNse({
      ...loaded,
      cm_get_stock_quote: ({ symbol }) => quoteFor(symbol, 100, 125),
      get_corporate_actions: () => ({ actions }),
      get_stock_history: servesHistory(dailyBars(from, TODAY, closeOn)),
      get_stock_vs_index: () => realResponse('get_stock_vs_index'),
    });

  it('sees through a split', async () => {
    const { api } = market([split], '2025-01-01', (date) => (date < split.exDate ? 500 : 100));
    const s = await snapshot(api, 'TCS');
    for (const figure of Object.values(s.returns)) expect(figure).toMatchObject({ value: expect.closeTo(0, 9), distortedBy: [] });
    for (const figure of Object.values(s.averages)) expect(figure).toMatchObject({ value: expect.closeTo(100, 9), distortedBy: [] });
    expect(s.fiftyTwoWeek).toEqual({ pctFromHigh: expect.closeTo(-20, 9), pctFromLow: expect.closeTo(9900, 9), distortedBy: [] });
    expect(s).toMatchObject({ historyStart: undefined, ignoredActions: [], versusNifty: { beta: 1.037 } });
  });

  it('flags exactly the figures that a demerger distorts', async () => {
    const { api } = market([demerger], '2025-01-01', (date) => (date < demerger.exDate ? 300 : 100));
    const s = await snapshot(api, 'TCS');
    const flagged = Object.entries({ ...s.returns, ...s.averages }).filter(([, figure]) => figure!.distortedBy.length > 0);
    expect(flagged.map(([name]) => name)).toEqual(['3M', '6M', '1Y', 'DMA 200']);
    expect(s.fiftyTwoWeek.distortedBy).toEqual([{ date: '2026-10-01', reason: 'Demerger' }]);
  });

  it('says what it cannot know about a new listing', async () => {
    const { api } = market([], '2026-11-10', () => 100);
    const s = await snapshot(api, 'NEWCO');
    expect(s.historyStart).toBe('2026-11-10');
    expect(s.returns['1M']).toBeDefined();
    expect(s.returns['3M']).toBeUndefined();
    expect(s.averages['DMA 20']).toBeDefined();
    expect(s.averages['DMA 50']).toBeUndefined();
  });

  it('stops at the quote for an unknown symbol', async () => {
    const { api, calls } = fakeNse({
      cm_get_stock_quote: () => {
        throw new ToolError('cm_get_stock_quote: Symbol not found');
      },
    });
    await expect(snapshot(api, 'NOPE')).rejects.toThrow('Symbol not found');
    expect(calls).toHaveLength(1);
  });
});

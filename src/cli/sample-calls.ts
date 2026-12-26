import type { ToolName } from '../mcp/nse.ts';
import type { ServerId } from '../mcp/servers.ts';

const TRADING_DAY = '2026-12-24';

/**
 * One representative call per tool, used by `npm run discover -- --samples`.
 *
 * Every argument is sent even where the description calls it optional, because
 * both servers mark all parameters as required in their schemas.
 */
export const SAMPLE_CALLS: { [S in ServerId]: Record<ToolName<S>, Record<string, unknown>> } = {
  'nse-bhavcopy': {
    get_top_by_volume: { date: TRADING_DAY, n: 5, sortBy: 'value' },
    get_top_movers: { date: TRADING_DAY, n: 5, direction: 'loss' },
    nse_lookup_symbol: { query: 'HDFC' },
    get_market_mood: { date: 'today' },
    get_index_valuation: { indexName: 'Nifty 50', months: 24, date: 'today' },
    get_market_breadth: { date: TRADING_DAY },
    // RELIANCE issued a 1:1 bonus in October 2024, inside this window.
    get_corporate_actions: { symbol: 'RELIANCE', fromDate: '2021-12-27', toDate: TRADING_DAY },
    get_index_movers: { date: 'today', period: '3M', n: 5, scope: 'equity' },
    compare_indices: { indexNames: ['Nifty 50', 'Nifty Midcap 100', 'NIFTY Smallcap 100'], months: 6, date: 'today' },
    get_ltp_by_date: { symbol: 'RELIANCE', date: TRADING_DAY },
    get_bulk_quote: { symbols: ['RELIANCE', 'TCS', 'INFY'] },
    get_volume_analysis: { symbol: 'RELIANCE', days: 30 },
    get_stock_history: { symbol: 'RELIANCE', months: 3, endDate: 'today' },
    get_index_snapshot: { date: 'today', filter: '' },
    get_volatility: { symbol: 'RELIANCE', days: 30 },
    get_price_performance: { symbol: 'RELIANCE' },
    search_symbols: { query: 'TATA' },
    get_stock_vs_index: { symbol: 'RELIANCE', indexName: 'Nifty 50', months: 24, date: 'today' },
    compare_stocks: { symbols: ['TCS', 'INFY', 'WIPRO'], months: 6 },
    get_index_history: { indexName: 'Nifty 50', months: 3, endDate: 'today' },
    get_cache_status: {},
    moving_average: { symbol: 'RELIANCE', days: 50 },
    get_52_week_high_low: { symbol: 'RELIANCE' },
    get_index_performance: { indexName: 'Nifty IT', date: 'today' },
  },
  'cm-market': {
    cm_get_live_market_data: { index: 'gainers' },
    cm_get_equity_stocks: { limit: 5, symbolFilter: 'RELI' },
    nse_get_losers: { limit: 5 },
    cm_get_call_auction_stocks: { limit: 5, symbolFilter: '' },
    cm_get_bond_stocks: { limit: 5, symbolFilter: '' },
    cm_get_live_gainers: {},
    nse_get_gainers: { limit: 5 },
    cm_get_data_status: {},
    cm_get_stock_quote: { symbol: 'RELIANCE' },
    cm_get_closing_bell: {},
    cm_get_index_quote: { indexName: 'NIFTY IT' },
    cm_get_open_bell: {},
    cm_get_sme_stocks: { limit: 5, symbolFilter: '' },
    cm_get_market_wrap: {},
    cm_get_live_losers: {},
    cm_get_live_indices: { group: 'sectoral', nameFilter: '' },
    nse_get_market_movers: { indexName: '', limit: 5 },
    cm_get_allstocks_status: {},
  },
};

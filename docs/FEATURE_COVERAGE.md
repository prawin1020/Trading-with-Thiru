# What NSE's MCP servers can and cannot support

Checked against live responses on 27 December 2026 (data for 24 December). The tools themselves are listed in
[NSE_MCP_TOOLS.md](NSE_MCP_TOOLS.md).

- **Ready**: a tool returns it.
- **Computed**: we calculate it from NSE's daily prices, from Phase 2 on.
- **BLOCKED**: no tool provides the data. It stays off until there is another source.

## Coverage by feature

### Stocks: price and technical

| Field | Status | Source or reason |
|---|---|---|
| Open, high, low, close, volume | Ready | `get_stock_history`, `get_bulk_quote` |
| Turnover | Ready | `get_stock_history` (rupees) or the live quote (Rs crore); `get_bulk_quote` leaves it out |
| 52-week high and low, distance from each | Ready | Live quote, which already allows for splits and bonuses |
| Returns 1D to 3Y, YTD | Computed | Adjusted for splits and bonuses |
| Return 5Y | Computed, often missing | NSE keeps a rolling five years, now from 27 December 2021, so the starting price is usually just out of reach until our own database is older |
| DMA, EMA, RSI, MACD, Bollinger %B, ATR, ADX, golden cross | Computed | |
| Volume against its 20-day average, spikes, volatility | Computed | |
| New or near 52-week high, 20-day breakout, gap up or down | Computed | |
| Beta and relative strength against Nifty | Computed | `get_stock_vs_index` gives a figure to check against |
| Delivery % | **BLOCKED** | `deliveryQty` exists but was 0 in all 1,305 daily bars checked, across 6 stocks |
| Circuit hit, circuit count | **BLOCKED** | No tool returns price bands |
| Company name, sector, industry | **BLOCKED** | No tool returns them |

### Sectors, indices and the market

| Field | Status | Source or reason |
|---|---|---|
| Sector rank by distance from 52-week high | Ready | `get_index_performance` |
| Sector rank 1 and 3 months ago | Ready | The same tool with a past date (tried on one index) |
| Index P/E, P/B, dividend yield | Ready | `get_index_valuation`, `get_index_snapshot` |
| India VIX level and change | Ready | `get_market_mood`, `cm_get_index_quote` |
| Stock against index | Ready | `get_stock_vs_index` |
| Advances and declines | Ready | NSE has three versions that differ, so the UI must say which it shows (see below) |
| Stocks in a sector, sector breadth | **BLOCKED** | No tool lists index members. Bank Nifty is the one exception: its 14 stocks can be read off its gainers and losers lists |

The ranking covers the 23 indices NSE itself counts as sectors. Two of them, Nifty Cement and Nifty REITs & Realty, are
listed but not ranked, because NSE has less than 52 weeks of data for them. NSE files other indices, such as Nifty India
Defence, Nifty Energy and Nifty Power, elsewhere; adding one is a line in `src/market/sectors.ts`.

### Universes

| Universe | Status | Source or reason |
|---|---|---|
| All NSE | Ready | `cm_get_equity_stocks`, one call per first letter or digit (500 rows at most per call). Its 3,189 rows include ETFs |
| Custom watchlist | Ready | |
| Nifty 50, 100, 200, 500, Midcap 150, Smallcap 250, sector indices | **BLOCKED** | No tool lists index members |

### Fundamentals

NSE's tools have none, and no market capitalisation per stock either. All of it waits for the CSV import in Phase 5.

### Pre-built screens

| Screen | Can run |
|---|---|
| Near 52W High Leaders, Golden Cross, Volume Breakout, Oversold Quality | On NSE data alone |
| Momentum 6M | With the CSV import, because it filters on market cap |
| Quality Compounders, Value, Low Debt Growth, Quality Momentum | With the CSV import |
| Sector Leaders | **BLOCKED** until there is a source for sector members |

## Traps in NSE's data

Each of these was seen in a live response.

| What NSE does | What the app does |
|---|---|
| Daily prices and `get_52_week_high_low` ignore splits. KOTAKBANK came out 77.1% below its high; the true figure was 5.0% | Adjusts prices itself |
| Gives no adjustment for a demerger. VEDL's 52-week high of 795 dates from before its demerger of 30 April 2026 | Marks the figure UNADJUSTED and leaves the stock out of rankings |
| Can state a wrong bonus factor. TVSMOTOR's preference-share bonus of August 2025 is listed as 4:1, but the price did not move | Applies a factor only if the opening price agrees with it |
| Reports failures inside successful replies | Treats them as errors |
| `nse_get_gainers` and `nse_get_losers` always fail with a Java error | Uses `nse_get_market_movers`, which works |
| `get_corporate_actions` returns an empty list for an unknown symbol, and also for a plain `M&M` | Checks the symbol first, and sends `M%26M` |
| `updatedAt` is when NSE refreshed its cache, not when the stock traded | Shows `latestTimestamp` |
| On an ex-date the live `preClosePrice` is unadjusted but `perChange` is adjusted | Uses `perChange` |
| `get_price_performance` counts back from today's date, the index tools from the last trading day | Computes every return the second way |
| `get_top_movers` mixes in bonds, and lists splits as crashes | Does not use it |
| `get_ltp_by_date` and `moving_average` return a bare number with no date | Does not use them |
| Turnover comes in rupees, in Rs crore, or as text such as `"28.06 L"`, depending on the tool | Converts at the edge (Phase 2) |
| End-of-day data leaves out weekend sessions. 1 February 2026 (Budget day) and 8 November 2026 (Diwali) are missing | Dates every return by the day it really starts from. Phase 2 will take the previous close from `prevClose`, which is right on the day after |
| On rare days `get_stock_history` holds another market's row. VEDL shows 2 shares traded on 15 October 2025, when only its same-day-settlement row was kept | Drops such a day |
| The live feed's 52-week range for an index can disagree with NSE's own daily prices. It gives Nifty Chemicals a high of 31,895.45, but the highest daily bar since March 2025 is 31,026.95 | Takes index ranges from end-of-day data |
| A renamed company's history is split. ETERNAL's older prices are under ZOMATO, and no tool links the two | Shows the date the history starts |
| Marks every parameter as required, even those described as optional | Always sends them all |
| Has no holiday calendar | Trusts the date in the response, not the clock |

Advances and declines for 24 December 2026, three ways:

| Tool | Up | Down | Unchanged | What it counts |
|---|---|---|---|---|
| `get_market_breadth` | 1,418 | 2,209 | 120 | 3,747 rows. NSE does not say which, but the mainboard has fewer |
| `get_market_mood` | 1,108 | 1,856 | 49 | 3,013 mainboard shares, series EQ, BE and BZ |
| `cm_get_market_wrap` | 1,035 | 1,579 | 39 | 2,653 mainboard shares, series EQ only |

## Staying within NSE's limits

NSE publishes no call limit. On 27 December 2026 its firewall refused us (HTTP 403) after about 300 calls in 14 minutes,
some 180 of them in the last four. A single call 17 minutes later worked again. The client now starts at most one call every 3
seconds, and if it is refused it stops and says to wait 15 minutes.

At that pace, for Phase 2:

| Job | Calls | Time |
|---|---|---|
| Nightly prices, 500 stocks (`get_bulk_quote`, 50 at a time) | 10 | 30 seconds |
| Nightly values of all 153 indices (`get_index_snapshot`) | 1 | |
| First load, 13 months for 500 stocks | about 2,500 | about 2 hours |
| First load, 5 years for 500 stocks | about 10,000 | over 8 hours |

Whether NSE accepts that many calls in a day is unknown. The first load must therefore be able to stop and resume, and
is best spread over several nights.

# What NSE's data can and cannot support

Checked against live replies on 27 December 2026 (prices of 24 December). NSE's tools are listed in
[NSE_MCP_TOOLS.md](NSE_MCP_TOOLS.md).

- **Ready**: works now, from the local database unless a tool is named.
- **Possible**: the data is there, the feature is not built yet.
- **BLOCKED**: no source provides the data. It stays off until there is one.

## Coverage by feature

### Stocks: price and technical

| Field | Status | Source or reason |
|---|---|---|
| Open, high, low, close, volume | Ready | Raw as published; adjusted for splits and bonuses in the view `adjusted_bars` |
| Turnover | **BLOCKED** for queries | The backfill stores it, but the nightly bulk quote leaves it out, and a call per stock would break the budget. So newer days have none |
| 52-week high and low, distance from each | Ready | Adjusted |
| Returns 1D, 1W, 1M, 3M, 6M, YTD, 1Y | Ready | Adjusted |
| Returns 3Y, 5Y | Ready after `backfill --years 5` | NSE keeps a rolling five years, so a full 5Y return appears only once the database is older than that |
| DMA 20/50/100/200, EMA 20/50, RSI 14, ATR 14, 30-day volatility | Ready | |
| Golden cross, death cross, EMA and price crossovers | Ready | `screen -- stock` shows the day of a crossing. Queries test the state, such as `DMA 50 > DMA 200` |
| Volume against its 20-day average | Ready | |
| Relative strength against Nifty 50, 3M and 6M | Ready | |
| MACD, Bollinger %B, ADX, beta, 90-day volatility, 20-day breakout, gap up or down | Possible | From the same daily prices |
| Company name, industry | Ready for the 522 stocks in an index list | NSE's index lists. No tool returns them for other stocks |
| Delivery % | **BLOCKED** | `deliveryQty` exists but was 0 in every daily bar checked |
| Circuit hit, circuit count | **BLOCKED** | No tool returns price bands |

How each figure is worked out. All of them use prices adjusted for splits and bonuses, and leave dividends out.

| Figure | Definition |
|---|---|
| Returns | Close to close, from the last trading day on or before the same date so many months earlier. 1W goes back 7 days, YTD to 31 December. 1D uses NSE's own previous close |
| 52-week high and low | Highest high and lowest low of the last 12 calendar months, today included |
| DMA | Mean of the last N closes |
| EMA | Weight 2 / (N + 1), started with the mean of the first N closes |
| RSI 14, ATR 14 | Wilder's smoothing |
| 30-day volatility | Sample standard deviation of the last 30 daily changes, times √252 |
| Volume against its 20-day average | Today is one of the 20 days |
| Relative strength | The stock's return minus the Nifty 50's between the same two days, in percentage points |
| Crossovers | Flagged on the day one line moves above or below the other. Golden cross: DMA 50 above DMA 200. Death cross: below |

For RELIANCE on 24 December 2026, NSE's own tools give the same DMA 50, 52-week high and low, and dates. Their
volatility is 18.08 and the app's 18.05, because `get_volatility` takes 29 logarithmic changes and the population formula.

### Sectors, indices and the market

| Field | Status | Source or reason |
|---|---|---|
| Sector rank by distance from the 52-week high | Ready | One index per sector, or all 21. See [SECTORS.md](SECTORS.md) |
| Stocks in a sector, sector breadth | Ready | |
| Sector rank 1 and 3 months ago | Possible | Index values are stored day by day |
| Index P/E, P/B, dividend yield | Possible | Stored every day with the index values |
| India VIX level and change | Possible | Stored every day |
| Advances and declines of the whole market | Possible | NSE has three versions that differ, so the page must say which it shows (see below) |

### Universes

| Universe | Status | Source or reason |
|---|---|---|
| Nifty 50, 100, 200, 500, Midcap 150, Smallcap 250, India Defence, 23 sector indices | Ready | NSE's lists. See [data/constituents](../data/constituents/README.md) |
| Custom watchlist | Possible | |
| All NSE | Possible, but not every night | `cm_get_equity_stocks` lists them (3,189 rows including ETFs). Prices for all would take about 64 calls a night and 19,000 to load |

### Fundamentals

NSE's tools have none, and no market capitalisation per stock either. All of it waits for the CSV import in Phase 5. Until
then, queries on fundamentals are understood but answered with the error FIELD_NOT_AVAILABLE.

### Pre-built screens

[PREBUILT_SCREENS.md](PREBUILT_SCREENS.md) has their queries.

| Screen | Status |
|---|---|
| Near 52W High Leaders, Golden Cross, Volume Breakout, Oversold Quality | Ready |
| Sector Leaders | Ready: `npm run screen -- leaders`, `GET /api/sector-leaders`, and a saved screen for Healthcare |
| Momentum 6M | Ready but for its condition on market cap, which waits for the CSV import |
| Quality Compounders, Value, Low Debt Growth, Quality Momentum | With the CSV import |

### The pages

What the plan for phase 4 had, and what became of it. [QA_PHASE4.md](QA_PHASE4.md) says how to check each part, and
[PHASE4_GAP_AUDIT.md](PHASE4_GAP_AUDIT.md) goes through the specification line by line.

| Planned | Status |
|---|---|
| Query box, visual builder, universes, columns, sortable table, saved screens, shareable address | Ready, at `/screener` |
| Pre-built screens, own screens, cloning | Ready, at `/screens` and in the panel beside the screener |
| Sector rank, drill-down to stocks | Ready, at `/sector-leaders` |
| All fields with their other names, units and an example | Ready, at `/fields` |
| Stock with price chart, DMA 50 and 200, corporate actions, 52-week figures | Ready, as a drawer over the list. `/screener?stock=KOTAKBANK` links to it. There is no page `/stock/...` |
| Export | CSV only, which Excel opens. **Dropped:** an Excel file of its own |
| Sector heatmap and a chart of rank changes | **Dropped:** Sector Leaders is a table by decision |
| RSI in the price chart | **Dropped** for now. The newest RSI stands among the figures |
| Peers of a stock | Ready, as "Screen similar" in the drawer: all stocks with the same sector label |
| Live quote badge | **Dropped:** the pages show end-of-day prices only and never call NSE |
| Alert switch on a saved screen | Comes with alerts in phase 6 |
| Watchlist | The button is there and says phase 6 |
| shadcn/ui | **In its place:** parts of our own in `src/ui/kit`, on the same foundations, Radix and Tailwind. The originals are copied from a site that could not be reached from where this was built |

## Traps in NSE's data

Each of these was seen in a live reply.

| What NSE does | What the app does |
|---|---|
| Daily prices and `get_52_week_high_low` ignore splits. KOTAKBANK came out 77.1% below its high; the true figure was 5.0% | Adjusts prices itself |
| Gives no adjustment for a demerger. VEDL's 52-week high of 795 dates from before its demerger of 30 April 2026 | Marks the figure UNADJUSTED and leaves the stock out of rankings |
| Can state a wrong bonus factor. TVSMOTOR's preference-share bonus of August 2025 is listed as 4:1, but the price did not move | Applies a factor only if the opening price agrees with it |
| Rounds its factors to four decimals: 0.6667 for a 1:2 bonus | Uses the exact fraction, so adjusted prices are right to the paisa |
| Puts several events in one line and names the type after one of them: "Annual General Meeting/Dividend - Rs 5 Per Share" is a dividend | Judges every part, so that a demerger cannot hide behind a dividend |
| Sometimes sends another market's row in place of the share's own. VEDL shows 2 shares traded on 15 October 2025 (same-day settlement). STLTECH shows a block deal on 28 October 2026 with a "previous close" of 86.97; the real one was 910.90 | Accepts only the series the share itself trades in. A bulk quote does not name the series, so one whose previous close is not the stored one is checked against the history. Screens say how many days of the past year a stock lacks |
| Leaves out weekend sessions, seven since December 2021. The last two were 1 February 2026 (Budget day) and 8 November 2026 (Diwali). NSE's live feed has lower lows for five stocks, most likely from the first of them | Takes one-day changes from NSE's own previous close, which is right on the day after, and lists the gap in [DATA_ISSUES.md](DATA_ISSUES.md) |
| Cuts a reply about index values short where its two-year memory begins, without saying so | Treats only the days it received as loaded, and asks again for the rest |
| Has index values only from 7 October 2024, though stock prices go back to December 2021 | Leaves figures against the Nifty 50 blank before that |
| The live feed's 52-week range for an index can disagree with NSE's own daily prices. It gives Nifty Chemicals a high of 31,895.45, but the highest daily bar since March 2025 is 31,026.95 | Uses end-of-day data and lists every difference in [DATA_ISSUES.md](DATA_ISSUES.md) |
| Reports failures inside successful replies | Treats them as errors |
| `nse_get_gainers` and `nse_get_losers` always fail with a Java error | Uses `nse_get_market_movers`, which works |
| `get_corporate_actions` returns an empty list for an unknown symbol, and also for a plain `M&M` | Sends `M%26M`, and never lets an empty reply erase known events |
| `updatedAt` is when NSE refreshed its cache, not when the stock traded | Shows `latestTimestamp` |
| On an ex-date the live `preClosePrice` is unadjusted but `perChange` is adjusted | Uses `perChange` |
| `get_price_performance` counts back from today's date, the index tools from the last trading day | Computes every return the second way |
| `get_top_movers` mixes in bonds, and lists splits as crashes | Does not use it |
| `get_ltp_by_date` and `moving_average` return a bare number with no date | Does not use them |
| Turnover comes in rupees, in Rs crore, or as text such as `"28.06 L"`, depending on the tool | Stores stocks in rupees and indices in Rs crore, and names the unit in the column |
| A renamed company's history is split. ETERNAL's older prices are under ZOMATO, and no tool links the two | Shows the date the history starts, and lists symbols whose prices have stopped |
| Marks every parameter as required, even those described as optional | Always sends them all |
| Has no holiday calendar | Trusts the date in the reply, not the clock |

Advances and declines for 24 December 2026, three ways:

| Tool | Up | Down | Unchanged | What it counts |
|---|---|---|---|---|
| `get_market_breadth` | 1,418 | 2,209 | 120 | 3,747 rows. NSE does not say which, but the mainboard has fewer |
| `get_market_mood` | 1,108 | 1,856 | 49 | 3,013 mainboard shares, series EQ, BE and BZ |
| `cm_get_market_wrap` | 1,035 | 1,579 | 39 | 2,653 mainboard shares, series EQ only |

## Staying within NSE's limits

NSE publishes no call limit. On 27 December 2026 its firewall refused us (HTTP 403) after about 300 calls in 14 minutes,
some 180 of them in the last four. A single call 17 minutes later worked again. What the app does about it, and what each
job costs, is in [SYNC_BUDGET.md](SYNC_BUDGET.md).

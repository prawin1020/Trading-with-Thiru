# Fields

Every field a query can use. The app reads the tables on this page when it starts, so what stands here is what the query
language knows. `GET /api/fields` returns the same as JSON.

- **Names.** Capitals and spaces do not matter: `DMA 200`, `dma200` and the alias `200 DMA` are the same field.
- **Not available now.** A query with such a field is understood and can be saved. Running it gives the error
  `FIELD_NOT_AVAILABLE`, never an empty result.
- **Blank values.** A stock can lack a figure, for example because it was listed too recently. A blank value never
  matches, not even with `NOT` or `!=`, and each answer counts the stocks that were left out for it.

| Unit | How to write it |
|---|---|
| price | Rupees per share: `Close > 500` |
| % | `-5` or `-5%`. Both mean -5 |
| x | A multiple: `Volume vs 20D Avg > 1.5` |
| Rs cr | Crores of rupees: `Market Capitalization > 1000` |
| shares | A number of shares |
| 0-100 | A number from 0 to 100, without `%` |
| text | One of the known values, with or without quotes: `Sector = Healthcare` |

| Source | What it is |
|---|---|
| DB | The local database, brought up to date every evening |
| MCP | NSE's servers have it, but it is not stored |
| Fundamental | Company accounts and shareholdings, from the CSV import planned for Phase 5 |

## The stock

| Field | Aliases | Unit | Source | Available now | Meaning |
|---|---|---|---|---|---|
| Symbol | | text | DB | true | NSE's trading symbol, such as RELIANCE or M&M |
| Company Name | Company, Name | text | DB | true | As in NSE's index lists. The "Ltd." at the end can be left out |
| Sector | | text | DB | true | The industry under a shorter name, or one of a few narrower sectors such as Pharma |
| Industry | | text | DB | true | NSE's own classification, word for word |
| Index | Index membership | text | DB | true | An index that the stock is in now |

## Prices and what follows from them

All of it is end-of-day data, adjusted for splits and bonuses. How each figure is worked out is in
[FEATURE_COVERAGE.md](FEATURE_COVERAGE.md).

| Field | Aliases | Unit | Source | Available now | Meaning |
|---|---|---|---|---|---|
| Close | Price, Current price, Close price | price | DB | true | Closing price of the row's `as_of_date`. Never a live price |
| Open | Open price | price | DB | true | First price of that day |
| High | Day high | price | DB | true | Highest price of that day |
| Low | Day low | price | DB | true | Lowest price of that day |
| Volume | | shares | DB | true | Shares traded that day |
| Avg Volume 20D | Average Volume 20D, 20D Avg Volume | shares | DB | true | Mean of the last 20 trading days, that day included |
| Volume vs 20D Avg | Volume spike, Relative volume | x | DB | true | Volume divided by Avg Volume 20D |
| Turnover | | Rs cr | MCP | false | Value of the shares traded. NSE's nightly bulk quote leaves it out, so only the days of the first load have it |
| DMA 20 | 20 DMA, SMA 20 | price | DB | true | Mean of the last 20 closing prices |
| DMA 50 | 50 DMA, SMA 50 | price | DB | true | Mean of the last 50 |
| DMA 100 | 100 DMA, SMA 100 | price | DB | true | Mean of the last 100 |
| DMA 200 | 200 DMA, SMA 200 | price | DB | true | Mean of the last 200 |
| % from DMA 200 | DMA 200 distance, Distance from DMA 200 | % | DB | true | How far the close lies above the DMA 200, and negative below it |
| EMA 20 | 20 EMA | price | DB | true | The same with more weight on recent days |
| EMA 50 | 50 EMA | price | DB | true | |
| RSI 14 | RSI | 0-100 | DB | true | Relative strength index with Wilder's smoothing |
| ATR 14 | ATR | price | DB | true | Average true range: how far the price moves in a day |
| Volatility 30D | 30D Volatility | % | DB | true | Standard deviation of the last 30 daily changes, as a yearly figure |
| 52w High | 52 week high, 52-week high | price | DB | true | Highest price of the last 12 months |
| 52w Low | 52 week low, 52-week low | price | DB | true | Lowest price of the last 12 months |
| % from 52w High | % from 52 week high, % from 52-week high, From 52w High | % | DB | true | 0 at the high, and negative below it |
| % from 52w Low | % from 52 week low, % from 52-week low, From 52w Low | % | DB | true | 0 at the low, and positive above it |
| Return 1D | 1D Return, Return 1 day | % | DB | true | Change of the closing price since the trading day before |
| Return 1W | 1W Return, Return 1 week | % | DB | true | Since 7 days before |
| Return 1M | 1M Return, Return 1 month | % | DB | true | Since the same date one month before |
| Return 3M | 3M Return, Return 3 months | % | DB | true | |
| Return 6M | 6M Return, Return 6 months | % | DB | true | |
| Return YTD | YTD Return | % | DB | true | Since the last day of the year before |
| Return 1Y | 1Y Return, Return 1 year | % | DB | true | |
| Return 3Y | 3Y Return, Return 3 years | % | DB | true | In total, not per year. Blank until `npm run sync -- backfill --years 5` has run |
| Return 5Y | 5Y Return, Return 5 years | % | DB | true | In total, not per year. Blank until the database holds five full years |
| RS vs Nifty 3M | RS 3M, Relative strength 3M | % | DB | true | Return 3M minus that of the Nifty 50, in percentage points |
| RS vs Nifty 6M | RS 6M, Relative strength 6M | % | DB | true | The same over 6 months |

## Fundamentals

NSE's servers have none of these. The values will come from a CSV that you export from Screener.in.

| Field | Aliases | Unit | Source | Available now | Meaning |
|---|---|---|---|---|---|
| Market Capitalization | Market Capitalisation, Market Cap, Mcap | Rs cr | Fundamental | false | Value of all shares |
| Price to Earning | Price to Earnings, PE, P/E, PE ratio | x | Fundamental | false | |
| Price to book value | Price to book, PB, P/B | x | Fundamental | false | |
| Dividend yield | Div yield | % | Fundamental | false | |
| ROCE | Return on capital employed | % | Fundamental | false | |
| ROE | Return on equity | % | Fundamental | false | |
| Debt to equity | D/E | x | Fundamental | false | |
| Sales growth 3Years | Sales growth 3Y | % | Fundamental | false | Per year |
| Sales growth 5Years | Sales growth 5Y | % | Fundamental | false | Per year |
| Profit growth 3Years | Profit growth 3Y | % | Fundamental | false | Per year |
| Profit growth 5Years | Profit growth 5Y | % | Fundamental | false | Per year |
| Promoter holding | | % | Fundamental | false | |
| FII holding | | % | Fundamental | false | Held by foreign institutions |
| DII holding | | % | Fundamental | false | Held by Indian institutions |
| Pledged percentage | | % | Fundamental | false | Share of the promoters' holding that is pledged |
| Operating margin | Operating profit margin, OPM | % | Fundamental | false | |
| Net margin | Net profit margin, NPM | % | Fundamental | false | |
| Cash from operations last year | | Rs cr | Fundamental | false | |
| EPS | Earnings per share | price | Fundamental | false | |
| Book value | Book value per share | price | Fundamental | false | |
| Interest coverage | Interest coverage ratio | x | Fundamental | false | |
| Current ratio | | x | Fundamental | false | |
| Face value | | price | Fundamental | false | |

## Sector, Industry and Index

NSE's index lists give each stock one industry label. The three fields use it differently.

- **Industry** is that label: `Industry = Financial Services`.
- **Sector** is the same division under the shorter names of [config/sectors.json](../config/sectors.json), plus a few
  narrower sectors, each made up of the members of an NSE index. A stock can therefore have more than one: SUNPHARMA is
  in Healthcare and in Pharma. `Sector = Pharma` finds the stocks of that sector, and `Sector != Financials` those that
  are not in Financials at all.
- **Index** looks up the index lists: `Index = Nifty Bank`.

| Sector | Its stocks |
|---|---|
| Automobiles | Industry "Automobile and Auto Components" |
| Financials | Industry "Financial Services" |
| FMCG | Industry "Fast Moving Consumer Goods" |
| Media | Industry "Media Entertainment & Publication" |
| Metals | Industry "Metals & Mining" |
| Oil & Gas | Industry "Oil Gas & Consumable Fuels" |
| All others, such as Healthcare, Power or Textiles | The industry of the same name |
| Pharma | Members of Nifty Pharma |
| Bank, Private Bank, PSU Bank | Members of Nifty Bank, Nifty Private Bank, Nifty PSU Bank |
| Cement | Members of Nifty Cement |
| Defence | Members of Nifty India Defence |

**`Sector = Healthcare` is not the universe `sector:Healthcare`.** The first is a condition and finds every healthcare
stock of the universe, 44 of them in the Nifty 500 on 27 December 2026. The second is a universe: the 20 members of the
Nifty Healthcare Index, by which sectors are ranked.

A value that no stock has is an error, with the nearest known one as a suggestion. `GET /api/fields` lists the known
sectors, industries and indices.

## Not in the list

MACD, Bollinger %B, ADX, beta, 90-day volatility, gaps and 20-day breakouts could be worked out from the stored prices but
are not yet. Delivery percentages and circuit limits have no source at all. See [FEATURE_COVERAGE.md](FEATURE_COVERAGE.md).

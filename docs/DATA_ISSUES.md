# Data issues

Written by `npm run sync` after every run. Do not edit by hand. Newest prices: 2026-12-24.
The end-of-day data is the source of truth. Nothing here is corrected silently.

## Trading sessions missing from NSE's history

One-day changes stay right, because they use NSE's own previous close. Moving averages reach one session further back than they should. That day's high and low are unknown, so a 52-week high or low set in that session would be missed.

| Date | Subject | Detail |
|---|---|---|
| 2026-11-09 | market | 517 of 521 stocks name a previous close other than their last one on record, 2026-11-06. NSE's history lacks a session between the two days |
| 2026-02-02 | market | 509 of 509 stocks name a previous close other than their last one on record, 2026-01-30. NSE's history lacks a session between the two days |
| 2025-02-03 | market | 11 of 11 stocks name a previous close other than their last one on record, 2025-01-31. NSE's history lacks a session between the two days |
| 2024-05-21 | market | 11 of 11 stocks name a previous close other than their last one on record, 2024-05-17. NSE's history lacks a session between the two days |
| 2024-03-04 | market | 10 of 10 stocks name a previous close other than their last one on record, 2024-03-01. NSE's history lacks a session between the two days |
| 2024-01-23 | market | 10 of 10 stocks name a previous close other than their last one on record, 2024-01-19. NSE's history lacks a session between the two days |
| 2023-11-13 | market | 10 of 10 stocks name a previous close other than their last one on record, 2023-11-10. NSE's history lacks a session between the two days |

## Live feed against end-of-day data

NSE's live feed gives its own 52-week high and low. Where they differ from the daily bars, the daily bars are used. The live figure is only recorded here. A wider live range usually takes in a day that the daily bars lack: a missing session, or the time before the company changed its symbol.

| Date | Subject | Detail |
|---|---|---|
| 2026-12-24 | BHARATFORG | 52-week low: 1366.70 from daily bars, 1323.80 live |
| 2026-12-24 | BSE | 52-week low: 2530.00 from daily bars, 2377.40 live |
| 2026-12-24 | CANHLIFE | 52-week low: 119.10 from daily bars, 114.06 live |
| 2026-12-24 | EMCURE | 52-week high: 2403.80 from daily bars, 2429.90 live |
| 2026-12-24 | HEGAM | 52-week high: 384.90 from daily bars, 753.90 live |
| 2026-12-24 | ICICILIFE | 52-week high: 499.00 from daily bars, 706.80 live |
| 2026-12-24 | LTM | 52-week high: 4850.00 from daily bars, 6429.50 live |
| 2026-12-24 | MCX | 52-week low: 2125.50 from daily bars, 2068.50 live |
| 2026-12-24 | Nifty Chemicals | 52-week high: 31026.95 from daily bars, 31895.45 live |
| 2026-12-24 | Nifty Metal | 52-week low: 10723.95 from daily bars, 10741.80 live |
| 2026-12-24 | Nifty500 Healthcare | 52-week low: 17164.05 from daily bars, 16294.60 live |
| 2026-12-24 | PREMIERENE | 52-week low: 666.90 from daily bars, 660.00 live |
| 2026-12-24 | THANGAMAYL | 52-week low: 3120.40 from daily bars, 3057.00 live |

## Prices that cannot be adjusted

Demergers, rights issues and unexplained jumps come without a factor. Every figure whose window spans the day is left blank and marked UNADJUSTED, and screens skip it.

| Date | Subject | Detail |
|---|---|---|
| 2026-10-13 | OLAELEC | Rights 2:25 @ Premium Rs 17/- |
| 2026-10-01 | NATCOPHARM | Rights 2:21 @ Premium Rs 748/- |
| 2026-04-30 | VEDL | Demerger |
| 2025-12-05 | HINDUNILVR | Demerger |
| 2025-11-17 | ADANIENT | Rights 3:25 @ Premium Rs 1799/- |

## Adjustment factors that the price contradicts

NSE records a split or bonus, but the price did not move by it. The factor is not applied.

None found.

## Another market's price in place of the share's own

The row is dropped, so the stock has no price for that day, and a 52-week high or low set on it would be missed. If it is the newest day, screens leave the stock out until the next one. One-day changes stay right, because they use NSE's own previous close.

| Date | Subject | Detail |
|---|---|---|
| 2026-12-24 | DIVISLAB | NSE sent a row of series BL (68,025 shares) in place of the day's price. Also on 2025-10-09 |
| 2026-10-28 | STLTECH | NSE sent a row of series BL (6,01,900 shares) in place of the day's price |
| 2026-09-16 | IIFL | NSE sent a row of series T0 (5,000 shares) in place of the day's price |
| 2026-05-19 | M&MFIN | NSE sent a row of series N3 (231 shares) in place of the day's price. Also on 2026-05-15, 2026-05-14, 2026-05-07, 2026-04-16, 2026-04-01, 2026-03-16, 2026-03-12, 2026-03-10, 2026-03-09, 2026-03-04, 2026-02-26, 2026-02-10, 2026-02-09, 2026-02-02, 2026-01-21, 2026-01-09, 2025-12-17, 2025-12-10, 2025-12-08, 2025-12-02, 2025-11-27, 2025-11-25, 2025-11-12, 2025-11-04, 2025-11-03, 2025-10-28, 2025-10-16, 2025-10-13, 2025-09-30, 2025-09-26, 2025-09-23, 2025-09-22 |
| 2026-04-23 | RELIANCE | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-11-21 |
| 2026-04-09 | MAHABANK | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2026-04-02 | YESBANK | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-11-20, 2025-11-19, 2025-11-07, 2025-11-04, 2025-10-30, 2025-10-29, 2025-10-28, 2025-10-27, 2025-10-24, 2025-10-23, 2025-10-20 |
| 2026-03-23 | NHPC | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2026-03-05 | IDEA | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2026-02-24, 2026-02-23, 2025-12-24, 2025-12-23, 2025-12-03, 2025-11-20, 2025-11-19, 2025-11-18, 2025-11-17, 2025-11-14, 2025-11-13, 2025-11-12, 2025-11-11, 2025-10-30, 2025-10-29, 2025-10-28, 2025-10-27, 2025-10-24, 2025-10-23, 2025-10-20, 2025-10-17, 2025-10-14, 2025-10-13, 2025-10-10, 2025-10-09, 2025-10-06, 2025-10-01, 2025-09-24, 2025-09-22 |
| 2026-01-23 | NCC | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-12-23 | TATASTEEL | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-10-30, 2025-10-27, 2025-10-16, 2025-10-15, 2025-10-06, 2025-09-30 |
| 2025-12-05 | ONGC | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-12-04, 2025-11-20 |
| 2025-11-20 | GMRAIRPORT | NSE sent a row of series T0 (2 shares) in place of the day's price |
| 2025-11-20 | JIOFIN | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-11-19 | IOB | NSE sent a row of series T0 (3 shares) in place of the day's price. Also on 2025-10-28 |
| 2025-11-14 | NTPC | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-11-12, 2025-10-16 |
| 2025-11-13 | GAIL | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-11-03 |
| 2025-11-10 | BANKINDIA | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-10-24 |
| 2025-11-07 | ZEEL | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-11-04 | BHEL | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-31 | HYUNDAI | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-10-24 |
| 2025-10-31 | PNB | NSE sent a row of series T0 (2 shares) in place of the day's price. Also on 2025-10-23, 2025-10-16, 2025-10-10, 2025-10-07, 2025-10-01 |
| 2025-10-31 | SBIN | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-10-30, 2025-10-27, 2025-10-20, 2025-10-16, 2025-10-15, 2025-10-13, 2025-10-10, 2025-10-03, 2025-09-24 |
| 2025-10-30 | ASHOKLEY | NSE sent a row of series T0 (3 shares) in place of the day's price. Also on 2025-10-27, 2025-10-24 |
| 2025-10-30 | COALINDIA | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-30 | HDFCBANK | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-30 | IDBI | NSE sent a row of series T0 (2 shares) in place of the day's price. Also on 2025-10-23 |
| 2025-10-30 | NMDC | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-30 | TRIDENT | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-29 | ADANIPOWER | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-29 | IRB | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-10-24, 2025-10-23 |
| 2025-10-28 | JPPOWER | NSE sent a row of series T0 (3 shares) in place of the day's price |
| 2025-10-28 | MSUMI | NSE sent a row of series T0 (2 shares) in place of the day's price |
| 2025-10-27 | RITES | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-27 | SUZLON | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-23 | INFY | NSE sent a row of series T0 (5 shares) in place of the day's price. Also on 2025-10-20 |
| 2025-10-23 | MMTC | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-10-23 | WIPRO | NSE sent a row of series T0 (3 shares) in place of the day's price. Also on 2025-10-15, 2025-10-14, 2025-10-10, 2025-10-09, 2025-10-01, 2025-09-30 |
| 2025-10-16 | VEDL | NSE sent a row of series T0 (1 share) in place of the day's price. Also on 2025-10-15 |
| 2025-10-10 | SJVN | NSE sent a row of series T0 (2 shares) in place of the day's price |
| 2025-10-09 | HINDALCO | NSE sent a row of series BL (1,31,098 shares) in place of the day's price |
| 2025-09-30 | NATIONALUM | NSE sent a row of series T0 (1 share) in place of the day's price |
| 2025-09-29 | MANAPPURAM | NSE sent a row of series T0 (1,000 shares) in place of the day's price |
| 2024-09-27 | BAJAJFINSV | NSE sent a row of series BL (2,51,000 shares) in place of the day's price. Also on 2024-08-27, 2023-06-13 |
| 2023-03-02 | ADANIPORTS | NSE sent a row of series BL (8,86,00,000 shares) in place of the day's price |
| 2022-11-03 | APOLLOHOSP | NSE sent a row of series BL (1,58,442 shares) in place of the day's price |

## Days missing for single stocks

NSE gives no reason for these. Nothing is filled in, and one-day changes stay right here too.

None found.

## Prices NSE changed after they were stored

Stored prices are never changed, so the first version stays in use.

None found.

## What could not be loaded

The last request for these failed, on the day given. Screens name a stock that lacks prices instead of ranking it. It is asked for again on the next new day, or by the next backfill if nothing is loaded yet.

None found.

## Stocks with less than a year of prices

Figures over longer periods are blank. The 52-week range counts from the first day.

| Date | Subject | Detail |
|---|---|---|
| 2026-10-23 | ICICILIFE | First day under this symbol. The company is older: its corporate actions go back to 2022-06-16 |
| 2026-09-22 | HEGAM | First day under this symbol. The company is older: its corporate actions go back to 2022-08-24 |
| 2026-06-15 | VAML | First day with a price: a new listing, or an older company under a new symbol |
| 2026-06-15 | VEDPOWER | First day with a price: a new listing, or an older company under a new symbol |
| 2026-06-15 | VISL | First day with a price: a new listing, or an older company under a new symbol |
| 2026-06-15 | VOGL | First day with a price: a new listing, or an older company under a new symbol |
| 2026-05-14 | BAGMANE | First day with a price: a new listing, or an older company under a new symbol |
| 2026-03-30 | CMPDI | First day with a price: a new listing, or an older company under a new symbol |
| 2026-03-02 | CLEANMAX | First day with a price: a new listing, or an older company under a new symbol |
| 2026-02-27 | LTM | First day under this symbol. The company is older: its corporate actions go back to 2022-06-30 |
| 2026-02-16 | FRACTAL | First day with a price: a new listing, or an older company under a new symbol |
| 2026-02-09 | SIGMAADV | First day under this symbol. The company is older: its corporate actions go back to 2022-09-15 |
| 2026-01-19 | BHARATCOAL | First day with a price: a new listing, or an older company under a new symbol |

## Stocks without a price for the newest day

Screens name them instead of ranking them. Their old prices stay, so that a backtest still finds them.

| Date | Subject | Detail |
|---|---|---|
| 2026-10-22 | ICICIPRULI | Last day with a price: delisted, suspended, or now under another symbol |

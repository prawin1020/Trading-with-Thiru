# What it costs to stay up to date

In Phase 1, NSE blocked this app after about 180 calls in 4 minutes. Since then the app sends at most one call every 3
seconds, and NSE has not refused any of the 3,198 calls of the first load. For the nightly update there is also a budget
in [config/sync.json](../config/sync.json): **300 calls a day** (`dailyCallBudget`), and 600 for a run that has to make
up for a missed trading day (`catchUpCallBudget`).

`npm run sync -- budget` works out this table from the lists that are loaded. On 27 December 2026:

```
Universe                 Stocks  Normal day  After one missed day     First 13 months          All 5 years
-----------------------  ------  ----------  --------------------  ------------------  -------------------
Nifty 50                     50        31                    81          365 (19 min)   1,205 (1 h 01 min)
Nifty 100                   100        32                   131          665 (34 min)   2,255 (1 h 53 min)
Nifty 200                   200        34                   231    1,265 (1 h 04 min)   4,355 (3 h 38 min)
+ Nifty Midcap 150          250        35                   281    1,565 (1 h 19 min)   5,405 (4 h 31 min)
+ Nifty Smallcap 250        500        40                   531    3,065 (2 h 34 min)  10,655 (8 h 53 min)
+ only in a sector list     522        41                   553    3,197 (2 h 40 min)  11,117 (9 h 16 min)
```

Each line includes the ones above it, so the fifth is the whole Nifty 500. A star would mark what does not fit into the
budget. "At most" applies throughout: a stock listed recently needs fewer calls.

## The daily update fits: 41 calls for 522 stocks

| Calls | For |
|---|---|
| 3 | Opening the connection |
| 1 | Asking which days NSE has (`get_cache_status`) |
| 1 | All 153 indices of the new day (`get_index_snapshot`). One more after a weekend or a holiday |
| 11 | The new day for all stocks, 50 with each call (`get_bulk_quote`) |
| 25 | Corporate actions of 25 stocks in turn, so that each is checked about once a month |

On top of that, each stock that opens 5% or more away from its last close, beyond the market's own move, has its corporate
actions checked at once: 1.6 calls on an average day of the past 15 months, 19 on the worst, 2 March 2026. These come
first, because an unnoticed split would look like a crash.

Tried with the real data: a copy of the database without 24 December 2026 was updated in 44 calls and 2 min 12 s. All 520
prices and 30 indices came out the same as in the first load.

Nothing is ever loaded again. A run asks only for days after the last one stored. When none can be out, on a normal
weekend or after the evening's update, it sends nothing at all. NSE's tools offer no holiday calendar, so on a holiday
each run has to ask, which takes 4 calls.

Stocks that leave an index stay in the update, since a backtest that held one needs its later prices as well. They cost
one more call for every 50.

## After a missed trading day: 553 calls, within a budget of 600

NSE has no tool that returns the prices of chosen stocks for a past day. `get_bulk_quote` knows only the newest one, so
every stock that missed a day needs a call of its own. That call returns three months, so a longer absence costs hardly
more: one call for each further day, which brings all the indices.

The danger in 553 calls is not the 28 minutes they take, but that NSE blocks the app. Doing it once after a miss is very
different from doing it every day, so this is the rule:

1. **Normally the budget is 300.** The Nifty 500 needs 40.
2. **A run that finds a stock without a price for an earlier trading day gets 600**, for that run only. The larger budget
   is not stored anywhere, so the next run starts with 300 again.
3. **The most important stocks come first**: Nifty 50, then the rest of the Nifty 100, of the Nifty 200, Midcap 150,
   Smallcap 250, and last the stocks that only a sector list has. Each one's figures are ready as soon as its days are in.
4. **When NSE pushes back** (HTTP 403 or 429), the budget is 300 again at once, and stays there until the missed day is
   made up for. The rest follows on the next evenings by itself, and the day goes into
   [DATA_ISSUES.md](DATA_ISSUES.md).
5. **Until its turn comes, a stock is STALE.** Screens leave it out, say so, and never rank its older price among newer
   ones unless you ask for that. Then every row shows the date of its price.

Simulated with a copy of the real database, 522 stocks, and Monday missed:

| Run | Calls that day | Complete afterwards |
|---|---|---|
| Tuesday evening | 562, in 28 minutes | All 522 |
| Wednesday evening | 49 | All 522 |

And if NSE blocks the app after 250 calls on Tuesday:

| Run | Calls that day | Complete afterwards |
|---|---|---|
| Tuesday 18:30 | 250, then it stops | Nifty 200 and 39 of the next 50 |
| Tuesday 21:30 | 300, then it stops | Nifty 200, Midcap 150 and 34 of the Smallcap 250 |
| Wednesday 18:30 | 282 | All 522, with Wednesday's prices |

After more than a year away, even finding out which days are missing would take more than 300 calls. Then the update
refuses to start and sends you to the backfill.

Better still is not to miss a day. These three runs a day cost next to nothing when there is nothing to do:

```
CRON_TZ=Asia/Kolkata
30 18,21 * * 1-5  cd /path/to/this/folder && npm run -s sync -- daily >> sync.log 2>&1
0 8 * * 2-6       cd /path/to/this/folder && npm run -s sync -- daily >> sync.log 2>&1
```

The first line is for servers set to another time zone. Not every cron understands it; a computer set to Indian time does
not need it.

## The backfill: once, started by hand

The first load is outside the daily budget, since it cannot fit into it. It is a separate command that shows its cost and
sends nothing until you add `--start`:

```sh
npm run sync -- backfill                    # 13 months: what is missing, how many calls, how long
npm run sync -- backfill --start            # fetch it
npm run sync -- backfill --years 5 --start  # then go back as far as NSE has data
```

| | Per stock | Per index | 522 stocks and 30 indices |
|---|---|---|---|
| 13 months | 5 for prices, 1 for corporate actions | 2 | 3,197 calls, 2 h 40 min |
| 5 years | 20 and 1 | 5 | 11,117 calls, 9 h 16 min, of which the first 13 months are a part |

It goes through the stocks in the same order, and all of them get 13 months before any gets five years. Every reply is
saved the moment it arrives, together with how far it reaches. The job can be killed at any time; the same command
carries on with the first piece that is missing.

NSE's stock prices go back to 27 December 2021 and its index values only to 7 October 2024. Figures against the Nifty 50
cannot reach further back than that.

## When NSE refuses

| What happens | What the app does |
|---|---|
| HTTP 429, a server error or a dropped connection | Tries up to 4 times, waiting up to 5, 10 and 20 seconds in between, or as long as NSE asks, but no more than a minute |
| HTTP 403, NSE's block | Sends nothing for 15 minutes. The pause doubles with each further refusal, up to 4 hours |
| Either 429 or 403 while catching up | Goes back from 600 to 300 calls a day until the missed day is made up for |
| The budget is used up | Stops, keeps what it has, and carries on with the next run after midnight, Indian time |
| 10 stocks in a row fail | Stops, since the trouble is not with single stocks |

Every request is written to the table `mcp_call_log` before it goes out, with its time, job, tool, arguments, result and
duration. Pace, budget and pauses are read from that table, so they also hold after a restart and between two commands
running at once.

## Why not NSE's other bulk tools

| Tool | Used | Reason |
|---|---|---|
| `get_index_snapshot` | Yes | All indices of any day in one call |
| `get_bulk_quote` | Yes | 50 stocks a call, newest day only |
| `cm_get_equity_stocks` | For `npm run sync -- crosscheck` | Live 52-week ranges of every stock that starts with one letter |
| `get_top_by_volume` | No | Covers any day, but only 50 stocks, and without open, high and low |
| `get_top_movers` | No | Covers any day, but only the 50 biggest gainers or losers, bonds included, and without the open |

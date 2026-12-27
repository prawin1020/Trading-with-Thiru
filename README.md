# IndiaScreener AI

A stock screener for the Indian market, built on NSE's official MCP servers.

**Educational use only. Not investment advice.** It places no orders, and its live prices are delayed, so do not trade on them.

**NSE's data is for information and non-commercial use, and may not be redistributed.** This project claims no right to
any other use. Prices, index lists and the cache therefore stay on your computer, and git ignores them. Anything beyond
private use needs a licensed source; see [Another price source](#another-price-source).

**Status: phase 2 of 6.** A local database of prices, index members and indicators, kept up to date with few calls to
NSE, and a command line to screen it. There is no query language or web page yet.

## Setup

Needs Node 22.18 or newer.

```sh
npm install
npm test

npm run db:setup                    # create the database
npm run constituents -- download    # who is in which index, from NSE
npm run constituents -- import
npm run sync -- backfill            # what loading 13 months takes: about 3,200 calls and 2 h 40 min
npm run sync -- backfill --start    # load it; stop and start it again whenever you like
```

Then once every evening, after 18:30 IST:

```sh
npm run sync -- daily               # about 41 calls and 2 minutes
```

Do not skip a trading day if you can help it: catching up takes far more calls. [docs/SYNC_BUDGET.md](docs/SYNC_BUDGET.md)
has the numbers and a cron schedule.

## Screens

These read the local database and never call NSE.

```sh
npm run screen -- leaders             # the 5 sectors nearest their 52-week high, and the 10 nearest stocks in the first
npm run screen -- sector healthcare   # every stock of a sector
npm run screen -- breadth             # how many stocks take part in each sector's move
npm run screen -- trend               # Price > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70
npm run screen -- stock KOTAKBANK     # everything computed for one stock
```

`leaders` and `breadth` use one index per economic sector. Add `--research` for all 21 of NSE's, which overlap.
[docs/SECTORS.md](docs/SECTORS.md) explains the choice.

## Other commands

```sh
npm run sync -- status                # how complete the database is
npm run sync -- budget                # calls needed for each universe
npm run sync -- crosscheck            # compare 52-week ranges with NSE's live feed (about 50 calls)
npm run constituents -- status        # counts and overlaps of the index lists
npm run nse -- snapshot RELIANCE      # one stock straight from NSE, with a live price; also sector-rank, top-stocks "Nifty Bank"
npm run discover                      # ask NSE for its tools again and rebuild docs/NSE_MCP_TOOLS.md
```

Behind a company proxy, set `NODE_USE_ENV_PROXY=1` along with `HTTPS_PROXY`. Set `DATABASE_URL=file:/some/path.db` to
keep the database elsewhere.

## How it fits together

```
nse-bhavcopy (end of day)   cm-market (live, 1-3 min late)        NSE's index lists (CSV)
             \                 /                                            |
              src/mcp         one call every 3 s, budget, retries, log      |
                  |                                                         |
              src/providers   PriceProvider: NseMcpProvider           src/universe
                  |                                                         |
              src/sync        backfill and daily update                     |
                  |                                                         |
              SQLite          raw prices, adjustments, indicators, members with history, call log
                  |
              src/screen      ranking, breadth and screens; reads only the database
                  |
              src/cli         prints it, with source and date
```

- **Raw prices never change.** Database triggers refuse every update and delete. Split and bonus adjustments are derived
  and can be worked out again at any time (view `adjusted_bars`).
- **Demergers and unexplained jumps are not guessed at.** Figures that span one are blank and marked UNADJUSTED, and
  screens skip them.
- **Index members keep their history** from the first import on, and the database refuses to erase it. Stocks that leave
  are still kept up to date. So a backtest will not mistake today's winners for yesterday's members.
- **What is wrong with the data is written down** in [docs/DATA_ISSUES.md](docs/DATA_ISSUES.md) after every sync.
  End-of-day prices are the source of truth; where the live feed disagrees, it is only noted.

The database uses Prisma 7. Version 8 is out, but its SQLite support was still an early preview in December 2026. The
`overrides` in `package.json` give Prisma's command-line tool patched versions of two packages with known security holes.

More documents: [docs/FEATURE_COVERAGE.md](docs/FEATURE_COVERAGE.md) lists what NSE's data can support and its traps,
[docs/NSE_MCP_TOOLS.md](docs/NSE_MCP_TOOLS.md) every NSE tool with a sample, and
[data/constituents/README.md](data/constituents/README.md) where the index lists come from.

## Another price source

The sync knows its source only as a `PriceProvider` ([src/providers/price-provider.ts](src/providers/price-provider.ts)):
six methods for quotes, histories and corporate actions. To use a licensed vendor or your broker's API, implement them
and put your class in place of `NseMcpProvider` in `src/cli/sync.ts`. Screens and indicators stay as they are.

## Using NSE's servers directly in Claude Code

The app connects by itself. To ask Claude Code about the same data, add the servers there too:

```sh
claude mcp add --transport http nse-bhavcopy https://mcp.nseindia.in/bhavcopy/cm/mcp
claude mcp add --transport http cm-market https://mcp.nseindia.in/cmmkt/mcp
```

## Limits of the data

- No intraday, options or tick history.
- Stock prices go back to 27 December 2021, index values only to 7 October 2024.
- Sessions held on a weekend are missing from NSE's history: seven since December 2021, the last two on 1 February and
  8 November 2026. A 52-week high or low set on such a day is not known.
- No fundamentals. Those will come from a CSV you export from Screener.in; the import is planned for phase 5.

# IndiaScreener AI

A stock screener for the Indian market, built on NSE's official MCP servers.

**Educational use only. Not investment advice.** It places no orders, and its live prices are delayed, so do not trade on them.

**NSE's data is for information and non-commercial use, and may not be redistributed.** This project claims no right to
any other use. Prices, index lists and the cache therefore stay on your computer, and git ignores them. Anything beyond
private use needs a licensed source; see [Another price source](#another-price-source).

**Status: phase 5 of 6.** A local database of prices, index members and indicators, kept up to date with few calls to
NSE. Queries in the style of Screener.in run on it: on a web page, through an API or on the command line. Company
fundamentals can be imported from a Screener.in export and mixed with prices in one query. **So far only made-up figures were
imported, for tests.** Real ones wait for an export, which needs Screener Premium.

## Setup

Needs Node 22.18 or newer.

```sh
npm install
npm test

npm run db:setup                    # create the database, with the pre-built screens
npm run constituents -- download    # who is in which index, from NSE
npm run constituents -- import
npm run sync -- backfill            # what loading 13 months takes: about 3,200 calls and 2 h 40 min
npm run sync -- backfill --start    # load it; stop and start it again whenever you like
```

Then once every evening, after 18:30 IST:

```sh
npm run sync -- daily               # about 41 calls and 2 minutes
```

Do not skip a trading day if you can help it: catching up takes far more calls. For that one run the daily budget rises
from 300 to 600 calls. Stocks that still miss the newest day are STALE, and screens leave them out unless you ask for them.
[docs/SYNC_BUDGET.md](docs/SYNC_BUDGET.md) has the numbers and a cron schedule.

For fundamentals, make an export on Screener.in as [described step by step](docs/FEATURE_COVERAGE.md#how-to-make-the-export),
put it into `data/fundamentals/`, and import it with the day on which you made it:

```sh
npm run fundamentals -- import data/fundamentals/screen.csv --as-of 2026-12-29
```

[docs/FUNDAMENTALS.md](docs/FUNDAMENTALS.md) explains the report that follows, and what to do with companies it does not
recognise. Fundamentals stay as they are until the next import, so import again after each round of quarterly results.

After a `git pull`, run `npm install`, `npm run db:setup` and `npm run build` again. All three keep your data.

## The pages

```sh
npm run build
npm start                             # http://127.0.0.1:3000, for this computer only
```

- **Screener** is the home page. Type a query, with names that complete themselves, or click it together in the builder.
  Ctrl+Enter runs it, and `/` leads back to it from anywhere. Choose universe and columns, sort by any column, save the
  screen, or export it as CSV. The address holds the whole screen, so a bookmark or a copied link brings it back.
- **My Screens** lists your own and the pre-built screens with what each finds today, to run, clone, edit or delete.
- **Sector Leaders** ranks one index per sector by how near it is to its 52-week high. Its drill-down shows the members of
  the index, or all stocks with the sector label. That is not the same: 20 against 44 for Healthcare.
- **Fields** has every field with its other names, its unit and an example that you can put into your query.
- **A click on a row** opens a year of adjusted prices with both long averages, splits and bonuses, and every figure.

The pages show end-of-day prices only. Every page gives the date of the prices and that of the fundamentals. [docs/QA_PHASE4.md](docs/QA_PHASE4.md) lists what they do
and how to check it.

## Queries on the command line

```sh
npm run screen -- query "Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70"
npm run screen -- query "Volume > 2 * Avg Volume 20D AND Return 1M > 10" --universe midcap150 --sort "Return 1M" --limit 10
npm run screen -- query "Price to Earning < Industry PE AND ROCE > 15 AND Close > DMA 200"      # needs fundamentals
```

- [docs/FIELDS.md](docs/FIELDS.md) lists every field with its other names, its unit and whether it has data yet.
- [docs/API.md](docs/API.md#the-query-language) explains the language.
- [docs/PREBUILT_SCREENS.md](docs/PREBUILT_SCREENS.md) has eleven ready-made queries. Five of them need fundamentals.

Queries and all other screens read the local database and never call NSE. Each result says how many stocks could not be
tested, and why. The other screens are:

```sh
npm run screen -- leaders             # the 5 sectors nearest their 52-week high, and the 10 nearest stocks in the first
npm run screen -- sector healthcare   # every stock of a sector
npm run screen -- breadth             # how many stocks take part in each sector's move
npm run screen -- trend               # the first query above
npm run screen -- stock KOTAKBANK     # everything computed for one stock
```

`leaders` and `breadth` use one index per economic sector. Add `--research` for all 21 of NSE's, which overlap.
[docs/SECTORS.md](docs/SECTORS.md) explains the choice.

## The API

The same server answers programs:

```sh
curl http://127.0.0.1:3000/api/screen -H 'Content-Type: application/json' -d '{"query": "RSI < 35 AND Price > DMA 200"}'
```

It runs and checks queries, lists fields and universes, ranks sectors with their leading stocks, gives the price history of
a stock, and keeps saved screens. [docs/API.md](docs/API.md) describes all of it.

It is built with the route handlers of Next.js rather than Fastify. The pages need Next.js anyway, and this way there is
one server to start, and one address for pages and data. Little depends on the choice: the handlers are plain functions
from `Request` to `Response` in `src/api`, which is also how the tests call them. `src/app` only gives each one its
address.

## Other commands

```sh
npm run sync -- status                # how complete the database is
npm run sync -- budget                # calls needed for each universe
npm run sync -- crosscheck            # compare 52-week ranges with NSE's live feed (about 50 calls)
npm run constituents -- status        # counts and overlaps of the index lists
npm run fundamentals -- coverage      # how many stocks have fundamentals, for each field and universe
npm run nse -- snapshot RELIANCE      # one stock straight from NSE, with a live price; also sector-rank, top-stocks "Nifty Bank"
npm run discover                      # ask NSE for its tools again and rebuild docs/NSE_MCP_TOOLS.md
```

Behind a company proxy, set `NODE_USE_ENV_PROXY=1` along with `HTTPS_PROXY`. Set `DATABASE_URL=file:/some/path.db` to
keep the database elsewhere.

## How it fits together

```
nse-bhavcopy (end of day)   cm-market (live, 1-3 min late)     NSE's index lists (CSV)     Screener.in export (CSV)
             \                 /                                         |                          |
              src/mcp         one call every 3 s, budget, retries, log   |                          |
                  |                                                      |                          |
              src/providers   PriceProvider: NseMcpProvider        src/universe      FundamentalProvider: ScreenerCsv
                  |                                                      |                          |
              src/sync        backfill and daily update                  |                   src/fundamentals
                  |                                                      |                          |
              SQLite          raw prices, adjustments, indicators, members with history, fundamentals as dated
                  |           snapshots, saved screens, call log
                  |
              src/screen      queries, ranking and breadth; reads only the database  <--  src/query, from text to tree
               /      \
         src/cli      src/api, src/app      answers in JSON
         prints            |
                       src/ui               the pages; they read only what the API answers
                                            (src/ui/shadcn is copied with `npx shadcn add`)
```

- **Raw prices never change.** Database triggers refuse every update and delete. Split and bonus adjustments are derived
  and can be worked out again at any time (view `adjusted_bars`).
- **Demergers and unexplained jumps are not guessed at.** Figures that span one are blank and marked UNADJUSTED, and
  screens skip them.
- **A query never becomes SQL text.** The parser turns it into a tree, and the tree into SQL whose values are passed as
  parameters. Fields and sort orders come from a fixed list.
- **A screen makes no network call.** The tests cut the network off, for the handlers and for the whole server, and fail
  on any attempt to use it.
- **Text and builder cannot differ.** The builder edits the tree of the query, and the text is written from that tree.
- **Index members keep their history** from the first import on, and the database refuses to erase it. Stocks that leave
  are still kept up to date. For days before that import, only today's members are known, so any result for them is
  survivorship-biased. Every API answer with market data says so, with the date.
- **Fundamentals keep their own date.** Every import is a snapshot beside the earlier ones. Screens use the newest alone and
  say when it was made. A company that is not recognised with certainty is left out until someone has decided.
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
- NSE has no fundamentals. They come from the CSV that you export from Screener.in, and are as old as that. Before the first
  import, queries on them are understood and can be saved, but running one gives the error FIELD_NOT_AVAILABLE.

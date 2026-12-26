# IndiaScreener AI

A stock screener for the Indian market, built on NSE's official MCP servers.

**Educational use only. Not investment advice.** It places no orders, and its live prices are delayed, so do not trade on them.

**Status: phase 1 of 6.** A command line that proves the data works. There is no screener or web page yet.

## Setup

Needs Node 22.18 or newer.

```sh
npm install
npm test
```

## Commands

```sh
npm run nse -- sector-rank               # sectors by distance from their 52-week high
npm run nse -- top-stocks "Nifty Bank"   # stocks in a sector, by the same measure
npm run nse -- snapshot RELIANCE         # one stock: price, returns, averages, corporate actions
npm run discover                         # ask NSE for its tools again and rebuild the docs
```

The first run of each takes a minute or two, because the app asks NSE at most once every 3 seconds. After that it uses
the cache in `.cache/`: end-of-day data until 18:00 IST on the next weekday, live data for 60 seconds.

Run one command at a time. The 3-second gap is kept within a command, not between two running together, and NSE's
firewall blocks callers that go too fast.

`top-stocks` works only for Nifty Bank. NSE's tools do not say which stocks belong to any other index.

Behind a company proxy, set `NODE_USE_ENV_PROXY=1` along with `HTTPS_PROXY`.

## Using NSE's servers directly in Claude Code

The app connects by itself. To ask Claude Code about the same data, add the servers there too:

```sh
claude mcp add --transport http nse-bhavcopy https://mcp.nseindia.in/bhavcopy/cm/mcp
claude mcp add --transport http cm-market https://mcp.nseindia.in/cmmkt/mcp
```

## How it fits together

```
nse-bhavcopy (end of day)     cm-market (live, 1-3 min late)
            \                     /
             src/mcp       connection, pacing, retries, cache
                   |
             src/market    checks each response, adjusts for splits, ranks
                   |
             src/cli       prints it, with source and date
```

- [docs/NSE_MCP_TOOLS.md](docs/NSE_MCP_TOOLS.md): every tool, its parameters and a sample response. Generated, not written by hand.
- [docs/FEATURE_COVERAGE.md](docs/FEATURE_COVERAGE.md): what can be built on them, what is blocked, and the traps in the data.

Code can only call tool names that NSE returned; any other name is a compile error.

## Limits of the data

- No intraday, options or tick history.
- NSE's daily prices are not adjusted. The app adjusts for splits and bonuses, and marks a figure UNADJUSTED when a demerger or an unexplained jump distorts it.
- No fundamentals. Those will come from a CSV you export from Screener.in; the import is planned for phase 5.

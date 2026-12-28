# The screener API

```sh
npm run build && npm start      # or npm run dev, which follows changes to the code
```

The server answers at http://127.0.0.1:3000, to this computer only, and has no login. It reads the local database and
never calls NSE. Every answer is JSON.

| Endpoint | What it does |
|---|---|
| `POST /api/screen` | [Runs a query](#running-a-query) |
| `POST /api/screen/validate` | [Checks a query](#checking-a-query) without running it |
| `GET /api/fields` | [All fields](#fields-universes-and-sector-leaders) of [FIELDS.md](FIELDS.md), for a query builder |
| `GET /api/universes` | The sets of stocks that a query can run on, with their size and how many of them are stale |
| `GET /api/sector-leaders` | The 11 sectors by distance from their 52-week high, and the first stocks of each |
| `GET /api/stock/<symbol>/history` | [Prices of one stock](#prices-of-one-stock) for a chart |
| `GET /api/screens` | [Saved screens](#saved-screens): the [pre-built ones](PREBUILT_SCREENS.md) and your own |
| `POST /api/screens` | Saves a screen |
| `GET /api/screens/<id>` | Gives one |
| `PATCH /api/screens/<id>` | Changes one |
| `DELETE /api/screens/<id>` | Deletes one |
| `POST /api/screens/<id>/clone` | Copies one |

The stocks and figures in the examples below are made up.

## Running a query

```sh
curl http://127.0.0.1:3000/api/screen -H 'Content-Type: application/json' \
  -d '{"query": "Price > DMA 200 AND RSI between 50 and 70", "limit": 1}'
```

| Request | Without it | |
|---|---|---|
| `query` | | See [the query language](#the-query-language) |
| `universe` | `nifty500` | An `id` from `GET /api/universes`: `nifty50`, `nifty100`, `nifty200`, `nifty500`, `midcap150`, `smallcap250`, `all`, or a sector such as `sector:Healthcare` |
| `columns` | `Close`, the fields of the query and that of `sort` | Names of up to 120 fields, such as `["Close", "RSI"]` |
| `sort` | `{"field": "% from 52w High", "direction": "desc"}` | Rows without a value for the field come last |
| `limit`, `offset` | 50 and 0 | At most 500 rows at a time |
| `include_stale` | `false` | Can also stand in the address, as `/api/screen?include_stale=true`, which then decides |

```json
{
  "rows": [
    {
      "symbol": "ALPHA", "company": "ALPHA Ltd.", "sector": "Healthcare",
      "as_of_date": "2026-12-24", "stale": false,
      "values": { "Close": 110, "DMA 200": 90.5, "RSI 14": 62.3, "% from 52w High": -0.52 },
      "notes": []
    }
  ],
  "total_matched": 2,
  "total_tested": 2,
  "excluded": {
    "stale": 1,
    "missing_data": { "DMA 200": 1 },
    "missing_data_reasons": { "DMA 200": { "the stock or the database has too little history for it": 1 } },
    "no_result": 0,
    "details": [
      { "reason": "STALE: prices complete only up to 2026-12-23", "stale": true, "as_of_date": "2026-12-23", "symbols": ["DELTA"] },
      { "reason": "No DMA 200: the stock or the database has too little history for it", "stale": false, "as_of_date": "2026-12-24", "symbols": ["GAMMA"] }
    ]
  },
  "query_canonical": "Close > DMA 200 AND RSI 14 BETWEEN 50 AND 70",
  "universe": { "id": "nifty500", "name": "Nifty 500", "stocks": 4 },
  "columns": ["Close", "DMA 200", "RSI 14", "% from 52w High"],
  "sort": { "field": "% from 52w High", "direction": "desc" },
  "limit": 1,
  "offset": 0,
  "include_stale": false,
  "warnings": ["1 stock of 4 left out as STALE. Include stale stocks to see them, each with its own date"],
  "data_as_of": "2026-12-24",
  "fundamentals": null
}
```

| Answer | |
|---|---|
| `rows` | The matching stocks, in order. `notes` says what is special about a row, for example why it is stale or lacks a value, or that a split changed its older prices |
| `total_matched`, `total_tested` | Matches on all pages together, and how many stocks the query could be tested on |
| `excluded` | The stocks that were not tested, and why. `missing_data` counts a stock under each field that it lacks, and `missing_data_reasons` divides these counts by reason |
| `query_canonical`, `ast` | How the query was understood: in its standard spelling, and as [a tree](#the-tree) |
| `universe`, `columns`, `sort`, `limit`, `offset`, `include_stale` | What the answer was made with, defaults included |
| `warnings` | What to know before trusting the result, in plain words. Show them |
| `data_as_of` | The newest trading day in the database. It is the date of the prices |
| `fundamentals` | The export that all fundamental figures are from: its own date `as_of`, `source`, `scope`, the number of `stocks`, and a `badge`. `null` before the first import |
| `sources` | Who provided that day's prices, when they were fetched, and the badge `EOD`: end-of-day prices, never live ones |
| `survivorship_bias` | Since when the index members are known. Anything worked out for an earlier day misses the companies that have left the index since |
| `disclaimer`, `took_ms` | The terms of use, and the time the server needed |

**Stale stocks.** A stock is stale when its newest prices are older than `data_as_of`. Normally it is left out and counted.
With `include_stale` it takes part with its old figures, marked `"stale": true` and with its own `as_of_date`, and a
warning says that the order compares prices of different days.

**Missing data.** A comparison with a blank value is never true. A stock that lacks a value of the query is therefore not
tested, unless it matches without it, as it can with `OR`. Before five years are loaded, for example, a query on
`Return 5Y` tests no stock at all: `total_tested` is 0, `missing_data` counts them all, and a warning says so. `no_result`
counts the stocks for which the query divides by zero.

**Fundamentals** come from one export with a date of its own ([FUNDAMENTALS.md](FUNDAMENTALS.md)). Three different reasons
can keep a stock from being tested on them: `not in Nifty 500 export`, `no row in the export` and `field blank in export`. The
badge is `SNAPSHOT`, or `SYNTHETIC FIXTURE` with `"synthetic": true` while the newest import holds made-up figures for tests. Show
it wherever you show such figures. A figure that looked wrong at the import has a note in its row that begins with `CHECK`.

## Checking a query

`POST /api/screen/validate` takes only `query`. It answers with status 200 even if the query is wrong, since that is what
was asked:

```sh
curl http://127.0.0.1:3000/api/screen/validate -H 'Content-Type: application/json' \
  -d '{"query": "Close > DMA 200 AND ROCEE > 22"}'
```

```json
{
  "valid": false,
  "runnable": false,
  "query_canonical": null,
  "ast": null,
  "errors": [
    {
      "code": "UNKNOWN_FIELD", "in": "query",
      "message": "Unknown field \"ROCEE\".", "position": 20, "length": 5,
      "expected": "a field name", "suggestion": "Did you mean ROCE?"
    }
  ]
}
```

A query can be `valid` without being `runnable`. That is so for every field without data yet, such as ROCE: the answer has
its tree, and the error `FIELD_NOT_AVAILABLE`.

## Fields, universes and sector leaders

`GET /api/fields` gives `fields` in the order of [FIELDS.md](FIELDS.md), and `operators`, the ones that numbers and texts
can take. A field with a fixed set of values, such as Sector, also lists them as `values`. If a column of the field would
be empty, `unavailable_because` says why in a few words, such as "No fundamentals imported yet", "Not in the newest export",
"Not offered in Screener export columns", "Not in nightly feed", or "History not loaded yet" for a field that queries can use
although no stock has a value for it so far, such as `Return 5Y`.

Three more parts stand there only where they are needed. `label` is what to beware of: "snapshot", "period unknown" or "not
verified". `formula` is how a field is worked out from others, such as `Debt / Market Capitalization`. `sign` marks percentages
that go up or down: "change" for good or bad news such as a return, and "distance" for how far a price is from another.

```json
{
  "name": "Volume vs 20D Avg",
  "aliases": ["Volume spike", "Relative volume"],
  "type": "number",
  "unit": "x",
  "source": "DB",
  "available_now": true,
  "meaning": "Volume divided by Avg Volume 20D"
}
```

`GET /api/universes` gives for each universe its `id` and `name`, the number of `stocks` and how many of them are `stale`,
and `members_as_of`, the date of its member list.

`GET /api/sector-leaders` ranks one index for each of 11 sectors, so that no sector counts twice
([SECTORS.md](SECTORS.md) has the reasons). `top` is the number of stocks for each, from 1 to 100. A sector has its
`rank`, the `values` of its index, `notes` where NSE's live feed gives another 52-week range, its `sub_sectors`, and its
`stocks` as rows like those above. The same list for one
sector comes from `POST /api/screen` with the `query_canonical` and `sort` of the answer and the sector's `universe`.

## Prices of one stock

`GET /api/stock/<symbol>/history?days=365` gives the daily closes of the last `days` calendar days up to the stock's newest
price, with both long averages. In an address, the `&` of a symbol such as M&M is written `%26`.

```json
{
  "symbol": "M&M", "company": "M&M Ltd.", "sector": "Healthcare",
  "as_of_date": "2026-12-24", "stale": false, "history_from": "2026-12-23", "days": 2,
  "prices": [
    { "date": "2026-12-23", "close": 100, "dma_50": null, "dma_200": null },
    { "date": "2026-12-24", "close": 104, "dma_50": null, "dma_200": null }
  ],
  "corporate_actions": [{ "ex_date": "2026-12-24", "type": "BONUS", "purpose": "Bonus 1:1" }],
  "adjustments": [{ "ex_date": "2026-12-24", "status": "applied", "factor": 0.5, "reason": "Bonus 1:1" }],
  "notes": ["ADJUSTED: Bonus 1:1 on 2026-12-24. Earlier prices are multiplied by 0.5, so they compare with today's"]
}
```

All prices are adjusted for splits and bonuses, so the 100 stands for a published price of 200. An average is `null` until the history from `history_from` on is long enough
for it. `corporate_actions` is what NSE announced, dividends and meetings included. `adjustments` is what the app did about
it, with one of three `status` values:

| `status` | Meaning |
|---|---|
| `applied` | Prices before `ex_date` are multiplied by `factor` |
| `ignored` | NSE states a factor, but the price did not move by it, so it is not used |
| `unadjusted` | A demerger, a rights issue or an unexplained jump. Prices before and after do not compare, and averages across it are `null` |

`notes` says the same in words. The answer also has the `data_as_of`, `fundamentals`, `sources`, `survivorship_bias` and
`disclaimer` of a screen. An unknown symbol gets the status 404.

## Saved screens

```sh
curl http://127.0.0.1:3000/api/screens -H 'Content-Type: application/json' \
  -d '{"name": "Strong and rising", "query": "Return 6M > 20 AND RSI > 60", "universe": "nifty200", "sort": {"field": "Return 6M"}}'
```

A screen has a `name`, perhaps a `description`, and `query`, `universe`, `columns`, `sort` and `limit` as above. What is
left out stays open as `null`, and these five can go to `POST /api/screen` as they are. The answer adds the `id`, the
tree, and whether the screen is `runnable`. One that needs fundamentals can be saved before there are any, and
`fields_without_data` names what it waits for.

- `PATCH /api/screens/<id>` changes only what it is sent. `null` brings back the default.
- `POST /api/screens/<id>/clone` takes `{}` or a `{"name": "..."}` for the copy.
- Pre-built screens have a `slug`, a short name such as `golden-cross`, that works in place of the `id`. They can only be
  cloned. If `pending` has a condition, it joins the query with the first import that has its field.

## Errors

Anything but a success looks like this, with one entry for each mistake:

```json
{
  "errors": [
    {
      "code": "FIELD_NOT_AVAILABLE", "in": "query",
      "message": "FIELD_NOT_AVAILABLE: ROCE (no fundamentals imported yet)", "position": 0, "length": 4,
      "expected": "a field that is available now",
      "suggestion": "Leave out the condition on ROCE for now. docs/FUNDAMENTALS.md says how to import them"
    }
  ]
}
```

`in` is the part of the request, such as `query`, `columns[2]` or `sort.field`. `position` counts the characters of that
part from 0, and `length` is how many are meant.

| Status | Code | Meaning |
|---|---|---|
| 400 | `EMPTY_QUERY`, `SYNTAX` | The query is empty or not well formed |
| 400 | `UNKNOWN_FIELD`, `UNKNOWN_VALUE`, `UNKNOWN_UNIVERSE` | There is no such field, sector, stock, index or universe |
| 400 | `TYPE_MISMATCH` | Something does not fit together, such as `Sector > 5` |
| 400 | `INVALID_RANGE` | A `BETWEEN` whose lower end is above its upper end |
| 400 | `LIMIT_EXCEEDED` | The query is too long or too deep |
| 400 | `INVALID_JSON`, `INVALID_REQUEST` | The body is no JSON, or has unknown or wrong parts. 415 without `Content-Type: application/json`, 413 above 100,000 characters |
| 404 | `NOT_FOUND` | There is no saved screen with this id, or no stock with this symbol |
| 409 | `PREBUILT` | Pre-built screens cannot be changed or deleted. Clone it |
| 422 | `FIELD_NOT_AVAILABLE` | The query is right, but a field has no data yet |
| 500 | `INTERNAL` | A fault in the app. The server's log has the details |
| 503 | `NOT_READY` | The database is missing, empty or old. The message names the command that helps |

## The query language

It follows Screener.in where possible: conditions in plain words, joined by AND and OR.

```
Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70
Sector = Healthcare AND (Return 3M > 10 OR Volume > 2 * Avg Volume 20D)
Sector IN (Healthcare, FMCG) AND NOT Index = Nifty 50
```

With fundamentals imported also `Price to Earning < Industry PE AND ROCE > 15`: a field can be compared with another one.

| | |
|---|---|
| Compare | `>` `<` `>=` `<=` `=` `!=`, with a field, a number or a calculation on each side |
| Range | `RSI between 50 and 70`, both ends included |
| List | `Sector IN (Healthcare, FMCG)`. Also `NOT IN` and `NOT BETWEEN` |
| Join | `AND`, `OR`, `NOT` and brackets. `AND` binds tighter: `A OR B AND C` means `A OR (B AND C)` |
| Calculate | `+` `-` `*` `/` and brackets: `Volume > 1.5 * Avg Volume 20D` |
| Percentages | `-5` and `-5%` both mean -5 |
| Texts | Sector, Industry, Symbol, Company Name, Index and Credit rating know `=`, `!=`, `IN` and `NOT IN`, but no `>` or `<`. Quotes are optional |

Capitals and spaces do not matter in the names of fields and values. [FIELDS.md](FIELDS.md) lists the fields with their
other names. A query can have 50 conditions, 10 levels of brackets and 10,000 characters.

### The tree

`ast` is what the parser made of the query, and what a saved screen keeps besides its text. Reading `query_canonical` again
gives the same tree. `Close > DMA 200 AND NOT RSI > 70`, for example:

```json
{
  "version": 1,
  "type": "and",
  "children": [
    { "type": "compare", "operator": ">", "left": { "type": "field", "name": "Close" }, "right": { "type": "field", "name": "DMA 200" } },
    {
      "type": "not",
      "child": { "type": "compare", "operator": ">", "left": { "type": "field", "name": "RSI 14" }, "right": { "type": "number", "value": 70 } }
    }
  ]
}
```

| `type` | Parts |
|---|---|
| `and`, `or` | `children` |
| `not` | `child` |
| `compare` | `operator`, `left`, `right` |
| `between` | `value`, `low`, `high` |
| `in` | `value`, `list` |
| `field` | `name`, as in FIELDS.md |
| `number`, `text` | `value` |
| `arithmetic` | `operator`, `left`, `right` |
| `negate` | `value` |

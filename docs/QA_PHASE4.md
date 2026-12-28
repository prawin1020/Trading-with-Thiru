# Checking the pages (phases 4 and 5)

`npm test` clicks through all of this in a real browser, on a made-up market with one of each special case
([tests/demo-market.ts](../tests/demo-market.ts)). It uses the Chrome or Edge on your computer. Without either, those tests
are skipped and say so.

To check by hand, start the server with `npm run build` and `npm start`, and open http://127.0.0.1:3000. The numbers below
belong to the prices of 24 December 2026. After a newer sync they differ, and the page shows its date at the top right and
beside the counts.

## Decisions

| Question | Decision |
|---|---|
| Can a field without data be chosen? | **No, anywhere.** In the columns list and in the builder it is grey and cannot be ticked. Its reason stands beside it, and a tooltip adds what the field means. It can still be typed into a query |
| Where do the reasons come from? | From `unavailable_because` in `GET /api/fields`. The pages have no list of their own |
| What of `Return 3Y` and `Return 5Y`? | The language can use them, but no stock has a value yet. So they are grey as well, with "History not loaded yet", until a longer history is loaded |
| How are index and sector told apart? | An index is always "Index: Nifty Healthcare (20)", a sector always "Sector label: Healthcare". The table heads that column "Sector label" |
| Numbers | Prices 1,23,456.70, and money in Rs crore the same way. Percentages with a sign and two decimals, and the % in the heading. RSI 68.7. Volume ratio 3.46x. A share of something, such as volatility, ROCE or promoter holding, has no sign, since it has no direction. Growth is green or red like a return |
| Adjusted prices | Shown as the API gives them. If a split or bonus changed older prices, a sign beside the symbol opens the API's note |
| When does a change take effect? | The query with Run or Ctrl+Enter. Universe, columns, order and "Include stale" at once |
| What is in a link? | Everything that makes up the screen: `universe`, `q`, `sort`, `cols`, and the open stock. The first addresses, `/` and `/sectors`, still work |
| Which columns are there? | The usual ones, and any other field that the query tests, so that nothing it depends on is hidden. Tested fundamentals come right after the close. Whoever chooses columns gets them again on the next visit |
| How old are the fundamentals? | As old as the last export, so they have a date of their own at the top of every page, above the results and in the stock. They are never mixed with an older export |
| What if the newest import is a test file? | The badge SYNTHETIC FIXTURE stands at all these places and in the first line of a CSV file |
| What does a name in use lead to? | A warning. Two screens can have the same name |

## The checks

| Do this | Expect |
|---|---|
| Open the page | The trend query is filled in and has run: 46 matched, 488 tested, 1 stale, missing data `DMA 200: 11 · % from 52w High: 3`. LAURUSLABS is first with -0.52 |
| Look below the table | "Index members known only from 27 Dec 2026", the source with the time it was fetched, and the disclaimer |
| Open "How this was interpreted" | `Close > DMA 200 AND % from 52w High > -5 AND RSI 14 BETWEEN 50 AND 70` |
| Type `ROCE > 22`, do not run | Amber, before any run: "No data yet for ROCE (No fundamentals imported yet)" |
| Now run it | An amber banner with FIELD_NOT_AVAILABLE, and no rows |
| Type `ROCEE > 22` | The word is marked, with "Did you mean ROCE?". A click on ROCE corrects it |
| Type `close > dm` | A list of names with their units. Arrow keys and Enter choose. Fields without data are grey |
| Type `price>200dma` and choose Format query | `Close > DMA 200`. Ctrl+Z brings the old text back |
| Choose an example query | It stands in the box, and the results are still the old ones |
| Press `/` anywhere, then Ctrl+Enter | The cursor is in the query box, and the query runs. Enter alone makes a new line |
| Open the builder and change a number | The text changes with it. Type into the text, and the builder follows |
| Open Columns | Twelve groups. Turnover, Return 3Y and 5Y, and all fundamentals are grey, each with its reason. The arrows at the right change the order |
| Choose Comfortable, then reload | The rows still stand wide |
| Click the sign at the top right | Light, then dark, then as the system. It stays that way after a reload |
| Tick "Include stale", run `Symbol = DIVISLAB` | One row, marked "Stale 23 Dec" |
| Click anywhere on a row, then press Escape | The stock opens, and the focus is back on its row |
| Open BOSCHLTD: `/screener?stock=BOSCHLTD` | 2,900.00, the note on the bonus and split, and no cliff in the chart on 23 December |
| There, choose Screen similar | `Sector = Automobiles` |
| Open VEDL: `/screener?stock=VEDL` | The line has a gap at the demerger, and DMA 200 is blank with the reason |
| Open `/screener?stock=NOPE` | "There is no stock "NOPE"", and the page behind it still works |
| Run `Close > 99999999` | "No matches", which is not an error |
| Choose Momentum 6M | "Modified: Market Cap condition pending an import of fundamentals" in the list and above the query |
| Choose Value Quality | "Needs an import of fundamentals", its query, an amber banner and no rows |
| Export CSV | `screen-YYYYMMDD-HHMM.csv`: first the query, universe, counts and source in lines with #, then the columns on the page, for all matching rows, with plain numbers |
| Save a screen as `Golden Cross` | A warning that the name is in use |
| Open My Screens | Every screen with what it finds today: Golden Cross 86, Momentum 6M 75, the fundamental ones — |
| Open Fields, search `atr`, choose Insert | `ATR 14 > 0.03 * Close` is added to your last query and not run |
| Look below Sector Leaders | A footnote on Nifty Chemicals: NSE's live feed gives a higher 52-week high than its daily prices |
| Copy the address into another window, reload, go back | The same screen each time |
| Make the window as narrow as a phone | Nothing sticks out, and the figures come right after the symbol |

## With fundamentals

These need an import. To try them without a real export, use the test file on a copy of the database, as
[FUNDAMENTALS.md](FUNDAMENTALS.md#test-files) describes. The numbers below belong to that file.

| Do this | Expect |
|---|---|
| Open any page | "Prices of 24 Dec 2026" and "SYNTHETIC FIXTURE Fundamentals of 28 Dec 2026" at the top |
| Run `Price to Earning < Industry PE AND ROCE > 15` | 14 of 29 stocks. "No row in the export: 469 · Field blank in export: Industry PE 1, ROCE 1", both dates and the badge. The three tested columns come right after the close |
| Point at the heading Debt to Market Cap | Its formula |
| Choose the columns Delivery % 1M and Leverage | "Delivery % 1M (snapshot)" and "Leverage (not verified)" |
| Click the sign beside COALINDIA | "CHECK: Price to Earning is 0.11, and below 1 is hardly possible" |
| Open COALINDIA | Fundamentals in a part of their own, with their date and badge |
| Open LAURUSLABS | "The export has no figures for this stock" |
| Choose Momentum 6M | The whole query with `AND Market Cap > 1000`, and no badge "Modified" |
| Run `Credit rating > 5` | "Credit rating is text, so > does not work with it" |
| Run `ROE > 15` | Amber: "not offered in Screener export columns" |
| Export CSV | The first line says SYNTHETIC FIXTURE, and another one gives the date of the fundamentals |

## The Healthcare case

There are two groups of healthcare stocks, and the page must never leave open which one it shows.

1. Open Sector Leaders and choose **Index: Nifty Healthcare (20)**.
2. "Index members (20)" is chosen. The page says "Showing 19 of the 20 members of Index: Nifty Healthcare, the index that
   this ranking uses". The universe is Index: Nifty Healthcare (20). DIVISLAB is stale and therefore missing.
3. Choose **All sector stocks in Nifty 500 (44)**. The page now says "Showing 43 of the 44 stocks of the Nifty 500 with
   Sector label: Healthcare, whether in the index or not". The universe is Nifty 500 (500), and the query
   `Sector = Healthcare`.
4. In the screener, run `Sector = Healthcare` on the universe Index: Nifty Healthcare (20). A note explains that both
   filters apply at once.

The browser tests do this on the made-up market, with 4 and 7 stocks. [tests/real-data.test.ts](../tests/real-data.test.ts)
checks the 20 and the 44 on the real prices, wherever there are some.

## What else was checked

- No page asks any other server for anything, and nothing a page does makes the server use the network. The tests fail on
  any attempt, and a content security policy makes the browser refuse one.
- A scan with axe (WCAG 2.2 AA) of 15 states, in light and dark, found no problem. It is not part of `npm test`.
- Nine deliberate faults in the pages were each noticed by a test, one of them only after the test had been sharpened.

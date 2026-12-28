# Checking the pages (phase 4)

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
| Numbers | Prices 1,23,456.70. Percentages with a sign and two decimals, and the % in the heading. RSI 68.7. Volume ratio 3.46x. Volatility has no sign, since it has no direction |
| Adjusted prices | Shown as the API gives them. If a split or bonus changed older prices, a sign beside the symbol opens the API's note |
| When does a change take effect? | The query with Run or Enter. Universe, columns, order and "Include stale" at once |
| What is in a link? | Everything that makes up the screen: query, universe, columns, order, and the open stock |

## The checks

| Do this | Expect |
|---|---|
| Open the page | The trend query is filled in and has run: 46 matched, 488 tested, 1 stale, missing data `DMA 200: 11 · % from 52w High: 3`. LAURUSLABS is first with -0.52 |
| Look below the table | "Index members known only from 27 Dec 2026", the source with the time it was fetched, and the disclaimer |
| Open "How this was interpreted" | `Close > DMA 200 AND % from 52w High > -5 AND RSI 14 BETWEEN 50 AND 70` |
| Type `ROCE > 22`, do not run | Amber, before any run: "No data yet for ROCE (Phase 5 fundamentals)" |
| Now run it | An amber banner with FIELD_NOT_AVAILABLE, and no rows |
| Type `ROCEE > 22` | The word is marked, with "Did you mean ROCE?" |
| Open the builder and change a number | The text changes with it. Type into the text, and the builder follows |
| Open Columns and scroll to "No data yet" | Turnover, Return 3Y and 5Y, and all fundamentals are grey, each with its reason |
| Tick "Include stale", run `Symbol = DIVISLAB` | One row, marked "Stale 23 Dec" |
| Open BOSCHLTD: `/?stock=BOSCHLTD` | 2,900.00, the note on the bonus and split, and no cliff in the chart on 23 December |
| Open VEDL: `/?stock=VEDL` | The line has a gap at the demerger, and DMA 200 is blank with the reason |
| Open `/?stock=NOPE` | "There is no stock "NOPE"", and the page behind it still works |
| Choose Momentum 6M | "Modified: Market Cap condition pending Phase 5" in the list and above the query |
| Choose Value | "Pending Phase 5", its query, an amber banner and no rows |
| Export CSV | All matching rows with plain numbers, the date and the source of each |
| Copy the address into another window, reload, go back | The same screen each time |
| Make the window as narrow as a phone | Nothing sticks out, and the figures come right after the symbol |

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
- A scan with axe (WCAG 2.2 AA) of eleven states, in light and dark, found no problem. It is not part of `npm test`.
- Nine deliberate faults in the pages were each noticed by a test, one of them only after the test had been sharpened.

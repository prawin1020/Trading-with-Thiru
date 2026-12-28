# Gap audit of phase 4

The first prompt for phase 4 reached this project only after the pages were built, at commit `838f2c5`. This page holds
every requirement of it against the code: as it was then, and as it is now. Where the two prompts differ, the later one
counts.

**Status:** Done, Partial, Missing, or Accepted-drop. The evidence is a test by its name, or a file. All tests with a page
click through the real server in a real browser.

## The questions of the audit

| Question | At `838f2c5` | Now |
|---|---|---|
| `/fields` page exists? | No | Yes |
| Autocomplete in the query box? | No | Yes |
| Format Query? | No | Yes |
| Copy Query? | No | Yes |
| Example queries dropdown? | No | Yes |
| Density toggle? | No | Yes |
| Dark/light manual toggle? | No, only as the system | Yes |
| Keys `/` and Ctrl+Enter? | Ctrl+Enter yes, `/` no | Yes, both |
| CSV query comment rows? | No | Yes |
| No-matches state distinct from an error? | Yes | Yes |
| Screen similar button? | No | Yes |
| Copy Symbol? | No | Yes |
| `aria-sort`? | Yes | Yes |
| Skeleton loading? | No, a line of text | Yes |
| Columns reorder and persist? | No. They were kept in the address and in a saved screen, not in the browser | Yes |
| Save duplicate-name warning? | No | Yes |

## Goal and stack

| Requirement | At `838f2c5` | Now | Evidence |
|---|---|---|---|
| First screen is the screener, ready to run | Done | Done | pages-screener: "opens with the proof screen, and shows the counts of the API as they are" |
| Money in Rs crore | Done | Done | ui-helpers: "%s %j is shown as %s". No field in crore has data before phase 5, so nothing shows it yet |
| % signed, two decimals | Done | Done | pages-screener: "has the usual columns, what the query tests, and numbers as India writes them" |
| Green and red only for returns and changes, never whole rows | Done | Done | pages-screener: "colours changes only, and never a whole row" |
| Next.js, TypeScript, Tailwind | Done | Done | `package.json` |
| shadcn/ui | Partial | Partial | `src/ui/kit` follows its pattern: Radix, Tailwind, and the code in the project. But the parts are written by hand. See [below](#left-open) |
| Only the API of phase 3, no database and no MCP from the pages | Done | Done | boundaries: "the pages know only the API: no database, no NSE and nothing of Node" |
| No hard-coded stock data | Done | Done | `src/ui/api.ts` is the only source of data. Names such as RELIANCE stand only in examples |
| Prices, database and constituents out of git | Done | Done | `.gitignore` |
| Header with data date, universe, tested, matched, stale | Partial, no universe | Done | pages-screener: "opens with the proof screen, and shows the counts of the API as they are" |
| Disclaimer | Done on both pages | Done on all four | pages-screens: "lists every screen with what it finds today, and leaves the pre-built ones alone" |

## Page 1: Screener

| Requirement | At `838f2c5` | Now | Evidence |
|---|---|---|---|
| Address `/screener` | Missing, it was `/` | Done | pages-others: "the first addresses lead to the new ones, with all they carry" |
| Navigation with four entries, date at the right | Partial, two entries | Done | pages-others: "the first addresses lead to the new ones, with all they carry" |
| Universes and sector indices with their counts | Done | Done | pages-others: "are told apart in the list of universes, and explained when both filter" |
| Stale count in the list of universes | Missing | Done | pages-others: "are told apart in the list of universes, and explained when both filter" |
| Query box: several lines, monospace | Partial, Enter ran the query | Done | pages-query: "runs with Ctrl+Enter, while Enter makes a new line" |
| Autocomplete with name, unit and availability | Missing | Done | pages-query: "completes field names from the list of the API" |
| Live validation, 400 ms after the last key | Partial, 200 ms | Done | pages-query: "asks the API about a text only once typing pauses" |
| Did-you-mean clickable | Partial, only shown | Done | pages-screener: "marks the place of a mistake, and a click on the proposal corrects it" |
| Run with Ctrl+Enter | Done | Done | pages-query: "runs with Ctrl+Enter, while Enter makes a new line" |
| Clear, Format Query, Copy Query | Missing | Done | pages-query: "formats, copies and clears the query, and Ctrl+Z takes it back" |
| Save Screen | Done | Done | pages-screens: "can be saved, changed, edited, cloned and deleted" |
| Example queries, inserted and not run | Missing | Done | pages-query: "puts in an example without running it, and every example works" |
| Builder: field, operator, value, AND/OR, remove | Done | Done | pages-builder: "follows the text, and the text follows it". AND/OR is chosen for each group, as the brackets of the language work |
| Add condition, add group | Done | Done | pages-builder: "adds conditions and groups, and takes formulas" |
| Builder and text in sync, both ways | Done | Done | pages-builder: "follows the text, and the text follows it" |
| The builder never destroys text it cannot read | Done | Done | pages-builder: "waits while the text has a mistake, and stays usable when a range is backwards for a moment" |
| Unavailable fields grey, with their phase | Done | Done | pages-table: "show every field without data grey, with the reason of the API, and do not let it be chosen" |
| Matched, tested, stale and missing data by field | Done | Done | pages-screener: "opens with the proof screen, and shows the counts of the API as they are" |
| Density: compact or comfortable | Missing | Done | pages-table: "stands close or wide, and remembers which" |
| Include stale, off at first | Done | Done | pages-table: "shows stale stocks only when asked, each with its own day" |
| 500 rows smooth | Done | Done | pages-table: "draws only the rows in sight, fetches more than 500 in steps, and still reaches the last one" |
| Heading and Symbol stay in sight | Done | Done | pages-table: "draws only the rows in sight, fetches more than 500 in steps, and still reaches the last one" |
| The default columns, `#` first | Partial, another choice | Done | pages-screener: "has the usual columns, what the query tests, and numbers as India writes them" |
| Distance from DMA 200 as a column | Missing | Done | engine: "works out the distance from DMA 200, and is blank with the same reason when the average is". It is a field of the API, so queries can use it too |
| Columns in groups | Partial, by availability only | Done | pages-table: "are listed in groups, and found by any of their names" |
| Columns: change the order | Missing | Done | pages-table: "change their order, also with the keyboard, and stay that way for the next visit" |
| Columns: kept in the browser and in a saved screen | Partial, not in the browser | Done | pages-table: "copies a link to the screen, with the columns that this browser remembers" |
| Sorting by the API, blanks last | Done | Done | pages-screener: "keeps every screen in the address: a reload, a link and the Back button bring it back" |
| Blanks shown as — | Partial, a shorter dash | Done | pages-screener: "has the usual columns, what the query tests, and numbers as India writes them" |
| Indian numbers, aligned right | Done | Done | ui-helpers: "%s %j is shown as %s", `src/ui/results.tsx` |
| A click on a row opens the drawer | Partial, only on the symbol | Done | pages-table: "opens a stock with a click anywhere on its row, and Escape leads back to the row" |
| Address with `universe`, `q`, `sort`, `cols` | Partial, other names | Done | ui-helpers: "has the names of the specification, and still understands the first links" |
| Empty: no matches | Done | Done | pages-screener: "tells apart why a list is empty" |
| Empty: field not available, amber | Done | Done | pages-screener: "warns in amber before a run on ROCE, and shows a banner and no rows after it" |
| Empty: syntax error, red, with position | Partial, no position after a run | Done | pages-screener: "marks the place of a mistake, and a click on the proposal corrects it" |
| Empty: all stale | Missing | Done | pages-screener: "tells apart why a list is empty" |
| CSV: columns on the page, with symbol, company, sector and date | Done | Done | pages-table: "exports the columns on the page and every match, after lines that say where they come from" |
| CSV: `screen-YYYYMMDD-HHMM.csv`, query in comment rows | Missing | Done | pages-table: "exports the columns on the page and every match, after lines that say where they come from" |

## Stock drawer

| Requirement | At `838f2c5` | Now | Evidence |
|---|---|---|---|
| A drawer instead of a page of its own | Accepted-drop | Accepted-drop | |
| Company, sector, close, 52 weeks, returns, averages, RSI, volume | Done | Done | pages-others: "draws the adjusted prices, marks the bonus and explains it" |
| Note on corporate actions, UNADJUSTED | Done | Done | pages-others: "says why averages are missing after a demerger" |
| Chart with DMA 50 and 200 to switch | Done | Done | pages-others: "draws the adjusted prices, marks the bonus and explains it" |
| Add to Watchlist, a stub for phase 6 | Missing | Done | pages-others: "copies the symbol, screens similar stocks, and leaves the watchlist to phase 6" |
| Copy Symbol, Screen similar | Missing | Done | pages-others: "copies the symbol, screens similar stocks, and leaves the watchlist to phase 6" |
| Escape closes | Done | Done | pages-others: "draws the adjusted prices, marks the bonus and explains it" |
| The focus returns to the row | Missing | Done | pages-table: "opens a stock with a click anywhere on its row, and Escape leads back to the row" |

## The other pages

| Requirement | At `838f2c5` | Now | Evidence |
|---|---|---|---|
| `/screens` with name, universe, query, matched, updated and the four actions | Missing. A panel beside the screener had all but Matched and Updated | Done, and the panel stays | pages-screens: "lists every screen with what it finds today, and leaves the pre-built ones alone" |
| Pre-built screens read-only, cloned to edit | Done | Done | pages-screens: "clones, edits and deletes, and says what is wrong with a query" |
| The six technical screens, fundamental ones pending | Done | Done | pages-screens: "say what the pre-built ones leave out or wait for" |
| Save dialog with name and description | Done | Done | pages-screens: "can be saved, changed, edited, cloned and deleted" |
| Warning about a name in use | Missing | Done | pages-screens: "warn about a name that is in use, but allow it" |
| `/sector-leaders`: 11 sectors, parts of a sector nested | Done, at `/sectors` | Done | pages-others: "Sector Leaders ranks the indices, with parts of a sector beneath it and without a rank" |
| A click on a sector leads to the screener, filled in | Partial | Done | pages-others: "the drill-down of Sector Leaders says which it shows, and switches between them". The later prompt puts the choice of 20 or 44 stocks in between, and from there "Open in the screener" leads on |
| Footnote on Chemicals | Missing | Done | api: "passes on that the live feed gives another 52-week high, as for Chemicals" |
| The same table as the screener | Done | Done | `src/ui/data-table.tsx` |
| Sector heatmap, chart of rank changes | Accepted-drop | Accepted-drop | |
| `/fields`: searchable, with aliases, unit, source, availability and example | Missing | Done | pages-screens: "lists every field of the API with its names, unit, source, reason and an example, and can be searched" |
| A click copies a field or puts it into the query | Missing | Done | pages-screens: "copies a name, and inserts an example into the last query without running it" |

## Use and appearance

| Requirement | At `838f2c5` | Now | Evidence |
|---|---|---|---|
| `/` leads to the query | Missing | Done | pages-query: "gets the focus with /, except where a / is being typed" |
| Skeletons while loading | Missing | Done | pages-screener: "shows where the table will be while the first rows load" |
| The time a query took | Done | Done | `src/ui/results.tsx` |
| Phone: the table scrolls sideways, the builder stacks, no column is hidden | Done | Done | pages-others: "fits a phone: nothing is wider than the screen, and the saved screens slide in" |
| Light and dark: as the system, or chosen and remembered | Partial, only as the system | Done | pages-others: "follows the colours of the system until some are chosen, and remembers those" |
| No gradients | Done | Done | `src/app/globals.css` |
| Labels, visible focus, `aria-sort` | Done | Done | pages-screener: "keeps every screen in the address: a reload, a link and the Back button bring it back". A scan with axe (WCAG 2.2 AA) of 15 states in light and dark finds nothing |

## Tests

| Requirement | At `838f2c5` | Now | Evidence |
|---|---|---|---|
| Validation, columns, numbers, address, banners, empty results | Partial, as far as those parts existed | Done | `tests/pages-screener.test.ts`, `tests/pages-table.test.ts`, `tests/ui-helpers.test.ts` |
| Run, sort, page, save, clone and delete on a mocked API | Done, on the real one | Done | `tests/page-fixture.ts`. The tests ask the real API about a made-up market, which also proves that both sides fit together |
| Checklist to go through by hand | Done | Done | `docs/QA_PHASE4.md` |
| No call to NSE or any other network but localhost | Done | Done | `tests/block-network.ts`, `tests/browser.ts` |
| CSV only, no Excel file | Accepted-drop | Accepted-drop | |

## Left open

**The original parts of shadcn/ui.** They are not a package but files that are copied from its site, and that site could
not be reached from where this was built. So the buttons, dialogs and lists in `src/ui/kit` are written by hand on the
same foundations.

- **Benefit of a change:** the code is what the specification names, and looks familiar to whoever knows shadcn/ui.
- **Cost:** a dozen small parts to replace and restyle, and every page to check again. The pages would neither look nor
  work better, since both stand on Radix and Tailwind.

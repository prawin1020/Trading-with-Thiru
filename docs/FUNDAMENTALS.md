# Company fundamentals

NSE publishes none, so they come from a file that you export from Screener.in. That needs Screener Premium.
[FEATURE_COVERAGE.md](FEATURE_COVERAGE.md#how-to-make-the-export) says step by step how to make the file: the query, the
columns and the button. Nothing is ever read from Screener's pages.

## Importing a file

Put it into `data/fundamentals/`, where git ignores it. Then:

```sh
npm run fundamentals -- import data/fundamentals/screen.csv --as-of 2026-12-29 --dry-run   # only shows what it would do
npm run fundamentals -- import data/fundamentals/screen.csv --as-of 2026-12-29
npm run fundamentals -- coverage     # how many stocks have a value, for each field and each universe
npm run fundamentals -- status       # every import so far, and which one the screens use
npm run fundamentals -- remove 3     # takes import 3 out again
```

`--as-of` is the day on which you made the export. The file does not say it, so the command insists on it.

The report shows what each column was taken for, which stock each line belongs to, what looks wrong, and which stocks of
the Nifty 500 have no line. The number of lines does not matter: a file with thousands of companies works the same way.

## How a line finds its stock

| Step | By | |
|---|---|---|
| 1 | NSE code | From a column called NSE Code, NSE or Symbol. The name is only compared, and a mismatch is reported |
| 2 | `symbol_map.csv` | What you decided yourself, for a name or for a code that has changed |
| 3 | ISIN | It stays the same when a company gets a new symbol |
| 4 | Name | Only if the file has neither codes nor ISINs, as a table copied from a page |

BSE codes are kept, but NSE's index lists have none to compare them with.

A name can be shortened: "Kotak Mah. Bank" is Kotak Mahindra Bank. Each word has to be the beginning of the full one, or have
its letters in order. That gives a likeness from 0 to 1. From 0.85 on the stock counts as found, if no other company comes
close and the price in the file is within 20% of its close. Below that nothing is taken for granted.

| Result | |
|---|---|
| Matched | Its figures are used |
| Needs review | Something fits, but not surely enough. It is not used |
| Unmatched | Nothing fits |
| Outside | Not in the Nifty 500, so it is left out. `--scope all` takes every stock of the database |

**Your review.** Lines to look at are written to `data/fundamentals/unmatched.csv`, with what they could be. Fill in the NSE
symbol, or `-` for a company that you do not need, copy the lines to `data/fundamentals/symbol_map.csv`, and import the same
file again. That map is in git. It holds names and symbols only.

## What is kept

- Every import is a snapshot beside the earlier ones. A newer one never changes an older one, and the database refuses it.
- **Screens use the snapshot with the newest date, and only that one.** Its gaps are not filled from older ones.
- The same file for the same day replaces itself.
- A file in which no company is recognised, or without a single figure, is not stored.
- The price in the file (CMP, Current Price) is not the close. It only serves to check the match, and no query can use it.
- Pages, API answers and CSV files give two dates: that of the prices, and that of the fundamentals.

## Why a stock has no figure

| Reason in the answer | Meaning |
|---|---|
| not in Nifty 500 export | The stock is in one of NSE's sector lists but not in the Nifty 500. On 27 December 2026 these were 22 |
| no row in the export | It is in the Nifty 500, but the file has no line for it, or none that was matched |
| field blank in export | It has a line, and this cell is empty or no number |

A field that no stock has a value for is refused with FIELD_NOT_AVAILABLE. So a query never finds nothing only because the
data is missing.

## Figures that look wrong

They are flagged in the report and in the notes of the stock, and stay in use. A real example is Taparia Tools, with a P/E of
0.1 and a dividend yield of 415.90%.

| Field | Lowest | Highest |
|---|---|---|
| Market Capitalization | 1 |  |
| Price to Earning | 1 | 1,000 |
| Industry PE | 1 | 1,000 |
| Dividend yield | 0 | 20 |
| Debt | 0 |  |
| Face value | 0.1 |  |
| Promoter holding | 0 | 100 |
| FII holding | 0 | 100 |
| DII holding | 0 | 100 |
| Pledged percentage | 0 | 100 |
| Delivery % 1M | 0 | 100 |

Flagged as well:

- Promoters, foreign and Indian institutions that together hold more than 100%.
- Altman Z Score, Current ratio, Leverage and Financial leverage far from those of all other companies: ten times as far
  outside the middle half as that half is wide. This needs at least 20 companies.
- A cell that is no number. It counts as blank.
- A name, an ISIN or a price that does not fit the stock of the NSE code.
- Shares times price far from the market capitalization. The same sum shows whether the file counts shares one by one or in
  crores.

## Columns

[FIELDS.md](FIELDS.md#fundamentals) has every field with the headings it is recognised by, long and short. An unknown
heading is reported and its cells are kept, but no query can use them. To use one, add its heading to the table
[Headings in an export](FIELDS.md#headings-in-an-export) and import the file again. No code has to change.

## Test files

[data/fundamentals/fixtures](../data/fundamentals/fixtures/README.md) has a file with made-up figures for 30 companies. The
import refuses it unless you add `--allow-synthetic`. Then every page, answer and CSV file carries the badge SYNTHETIC FIXTURE
until a newer real export is imported. Better try it on a copy of the database:

```sh
cp data/india-screener.db /tmp/try.db
export DATABASE_URL=file:/tmp/try.db
npm run fundamentals -- import data/fundamentals/fixtures/synthetic_30.csv --as-of 2026-12-28 --allow-synthetic
npm start
```

## Another source

The importer knows its source only as a `FundamentalProvider`
([src/providers/fundamental-provider.ts](../src/providers/fundamental-provider.ts)): a name, and one method that returns a
table. `ScreenerCsv` is the first. An interface of a licensed data vendor could be the next, with its key from the
environment. There is none yet.

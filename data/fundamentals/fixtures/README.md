# Test files for the import of fundamentals

**synthetic_30.csv: SYNTHETIC - NOT REAL FUNDAMENTALS - DO NOT USE FOR DECISIONS.**

No file here is a real export. Yours goes into the folder above, where git ignores it.
[FUNDAMENTALS.md](../../../docs/FUNDAMENTALS.md) says how to make and import one.

| File | What it is |
|---|---|
| `screener_sample_10.csv` | Ten real rows from a table on Screener.in, without codes and with shortened names. The date is unknown, so only tests import them, each with a date of its own |
| `synthetic_30.csv` | 32 lines in the form of a CSV download, with every column of the list. The companies exist, but every figure is made up of repeated digits. It is imported only with `--allow-synthetic`, and everything that shows it carries the badge SYNTHETIC FIXTURE |

## What is still missing in the ten rows

Only the ten names and two figures of Taparia Tools (P/E 0.1, dividend yield 415.90) have reached this project. The other
cells are blank until someone fills them in from the original table. Blank means "not received", not "no value".

## What is wrong on purpose in the synthetic file

| Line | What the import has to say about it |
|---|---|
| Hind. Unilever | Free cash flow is "n.m.", which is no number |
| Asian Paints | Promoters and foreign institutions together hold more than 100% |
| Titan Company | ROCE and Industry PE are blank |
| Coal India | A P/E of 0.11 and a dividend yield of 444.44%, like the real row of Taparia Tools |
| Eicher Motors | An Altman Z Score of 999.99, far from all others |
| Wipro | It has the NSE code of another company, TECHM |
| Mishra Dhatu Nig | It is in NSE's defence index but not in the Nifty 500, so it is left out unless you add `--scope all` |
| Fictional Inds. | No index list has its code |

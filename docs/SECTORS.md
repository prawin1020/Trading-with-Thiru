# Sectors

[config/sectors.json](../config/sectors.json) holds two views of the same data.

- **leaders**: 11 indices, one for each economic sector. Sector Leaders, breadth and the sector pages use this view.
- **research**: all 21 indices ranked in Phase 1. Several of them hold the same stocks, so it is for a closer look. Add
  `--research` to a command to see it.

Without the split, one good month for drug makers fills the first four places of the ranking with Nifty MidSmall
Healthcare, Nifty Pharma, Nifty500 Healthcare and Nifty Healthcare Index. That happened on 24 December 2026.

## Leaders: what is in, and why

No stock is in two of these indices.

| Sector | Index | Stocks | Why this index |
|---|---|---|---|
| Automobiles | Nifty Auto | 15 | The only one for cars, two-wheelers and their parts |
| Chemicals | Nifty Chemicals | 20 | The only one for this industry |
| Consumer Durables | Nifty Consumer Durables | 14 | The only one for this industry |
| Financials | Nifty Financial Services | 20 | The broadest of the seven finance indices: banks, lenders, insurers and an exchange |
| FMCG | Nifty FMCG | 15 | The only one for this industry |
| Healthcare | Nifty Healthcare Index | 20 | The broadest of the four for large companies: drug makers and hospitals |
| Information Technology | Nifty IT | 10 | The only one that holds nothing but IT |
| Media | Nifty Media | 10 | The only one for this industry. Small companies: 6 of the 10 are outside the Nifty 500 |
| Metals | Nifty Metal | 15 | The only one for this industry |
| Oil & Gas | Nifty Oil & Gas | 15 | The only one for this industry |
| Realty | Nifty Realty | 10 | The only one with a full year of history |

Nifty Bank, Nifty Private Bank and Nifty PSU Bank are parts of Financials. They are shown beneath it and take no rank.

## Research only: what is out, and why

"Shared" counts the stocks that are also in the leader. "Moves with it" is the correlation of daily changes with the
leader, from 24 December 2025 to 24 December 2026; 1.00 would mean in step every day.

| Index | Leader it would repeat | Shared | Moves with it | Why it is out |
|---|---|---|---|---|
| Nifty Bank | Financials | 5 of 14 | 0.96 | Banks are a part of finance. Nested |
| Nifty Private Bank | Financials | 4 of 10 | 0.96 | The same. Nested |
| Nifty PSU Bank | Financials | 1 of 12 | 0.73 | The same. Nested, and worth a look of its own: state banks often move differently from the rest |
| Nifty Financial Services 25/50 | Financials | 17 of 20 | 0.99 | The same sector with a cap on the weights |
| Nifty Financial Services Ex-Bank | Financials | 15 of 30 | 0.90 | Finance without the banks |
| Nifty MidSmall Financial Services | Financials | 5 of 30 | 0.84 | The same sector by company size |
| Nifty Pharma | Healthcare | 16 of 20 | 0.97 | Drug makers are a part of healthcare |
| Nifty500 Healthcare | Healthcare | 20 of 44 | 0.98 | Holds every stock of the leader and 24 smaller ones |
| Nifty MidSmall Healthcare | Healthcare | 12 of 30 | 0.89 | The same sector by company size |
| Nifty MidSmall IT & Telecom | Information Technology | 4 of 20 | 0.76 | Mixes two sectors: 16 IT and 4 telecom stocks |

NSE counts two more sector indices, which have less than the 52 weeks of history that the ranking needs:

- **Nifty Cement** began on 17 February 2026. None of its 12 stocks is in a leader, so from 17 February 2027 it can become the twelfth.
- **Nifty REITs & Realty** began on 4 March 2026. It shares 9 of its 15 stocks with Nifty Realty, so it will belong in research.

Nifty India Defence is a theme and not one of NSE's sector indices. Its stocks and prices are loaded for screens, but it is not ranked.

## What the leaders do not cover

They hold 158 of the Nifty 500 stocks. Some of the others are smaller companies of the same sectors. The rest belong to
industries for which none of the 21 indices exists:

| NSE industry | Stocks in the Nifty 500 | In a leader |
|---|---|---|
| Capital Goods | 69 | 2 |
| Consumer Services | 23 | 0 |
| Power | 19 | 0 |
| Services | 14 | 0 |
| Construction | 13 | 0 |
| Construction Materials | 11 | 0 |
| Telecommunication | 11 | 0 |
| Textiles | 5 | 0 |
| Diversified | 1 | 0 |

A strong run in power or capital goods will therefore not show up in Sector Leaders. NSE does have indices for some of
these, such as Nifty Power and Nifty Capital Goods, but publishes only their closing value. Without a daily high, their
distance from the 52-week high cannot be compared with the others. Stock screens are not affected: they run on the whole
Nifty 500 and show NSE's industry for each stock.

## Changing it

Edit `config/sectors.json`. Every leader and nested index must also be listed under `research`, or the app refuses to
start. Three settings matter only for queries: a leader's `industry` is the NSE label whose stocks `Sector = ...` finds,
its `aliases` are other names for it, and `narrower` lists further sectors, such as Pharma, that are made up of the members
of an index. [FIELDS.md](FIELDS.md#sector-industry-and-index) explains the difference.

A new index needs its member list first:

```sh
npm run constituents -- add "<index>" <address of NSE's CSV file>
npm run constituents -- import
npm run sync -- backfill --start
```

# Index member lists

`manifest.json` names every list: the index, NSE's address, the day it was downloaded, the number of stocks and the
file's SHA-256. The CSV files go into `raw/`. Git ignores them, because NSE's terms do not allow passing its data on and
this repository is public. The manifest lets anyone fetch the same files and check that nothing has changed.

All lists come from NSE (`nsearchives.nseindia.com`). No other source is used.

```sh
npm run constituents -- download             # fetch every list in the manifest
npm run constituents -- import               # load the files in raw/ into the database
npm run constituents -- status               # counts and overlaps
npm run constituents -- add "<index>" <url>  # one more list; refused unless it is a real CSV with a Symbol column
```

NSE changes its indices twice a year and now and then in between. Run `download` and `import` once a week, so that the
day a stock joined or left is recorded about right. If the download is refused, open the addresses in a browser, save
the files in `raw/` without renaming them, and run `import`.

## History

`import` never deletes a membership, and database triggers would refuse it. A stock that has left gets an end date, and
one that comes back gets a new entry. The database can therefore say who was in an index on a past day. The nightly update goes on with stocks that have left,
so their later prices are there too. Without them a backtest would forget the losers.

Nothing is known from before the first import on 27 December 2026, and the app says so when asked. Assuming that today's
members were always there would make every backtest look too good.

## Which addresses worked

Tried on 27 December 2026. Of the 15 addresses given for Phase 2, 14 worked. The one for Nifty India Defence
(`ind_niftyindiadefencelist.csv`) gave "404 Not Found"; NSE's real file is `ind_niftyindiadefence_list.csv`.

NSE has no single rule for its file names, so each of the others was tried until one gave a real CSV:

| Index | File that worked | Tried first, 404 |
|---|---|---|
| Nifty Consumer Durables | `ind_niftyconsumerdurableslist.csv` | |
| Nifty Oil & Gas | `ind_niftyoilgaslist.csv` | |
| Nifty Media | `ind_niftymedialist.csv` | |
| Nifty PSU Bank | `ind_niftypsubanklist.csv` | |
| Nifty Private Bank | `ind_nifty_privatebanklist.csv` | `ind_niftyprivatebanklist.csv` |
| Nifty Financial Services | `ind_niftyfinancelist.csv` | `ind_niftyfinancialserviceslist.csv` |
| Nifty Financial Services 25/50 | `ind_niftyfinancialservices25_50list.csv` | |
| Nifty Financial Services Ex-Bank | `ind_niftyfinancialservicesexbank_list.csv` | `ind_niftyfinancialservicesexbanklist.csv` |
| Nifty Chemicals | `ind_niftyChemicals_list.csv` | `ind_niftychemicalslist.csv`, `ind_niftychemicals_list.csv` |
| Nifty MidSmall Healthcare | `ind_niftymidsmallhealthcare_list.csv` | `ind_niftymidsmallhealthcarelist.csv` |
| Nifty MidSmall Financial Services | `ind_niftymidsmallfinancailservice_list.csv` (NSE's spelling) | `ind_niftymidsmallfinancialserviceslist.csv`, `ind_niftymidsmallfinancialservice_list.csv` |
| Nifty MidSmall IT & Telecom | `ind_niftymidsmallitAndtelecom_list.csv` | `ind_niftymidsmallittelecomlist.csv` |
| Nifty500 Healthcare | `ind_nifty500Healthcare_list.csv` | `ind_nifty500healthcarelist.csv` |
| Nifty Cement | `ind_niftyCement_list.csv` | `ind_niftycementlist.csv`, `ind_niftycement_list.csv` |
| Nifty REITs & Realty | `ind_niftyREITsRealty_list.csv` | `ind_niftyreitsrealtylist.csv` |

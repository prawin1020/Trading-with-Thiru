# Pre-built screens

`npm run db:setup` writes these screens from [config/screens.json](../config/screens.json) into the database, and
`GET /api/screens` lists them. They cannot be changed or deleted. To change one, make a copy of your own with
`POST /api/screens/<short name>/clone`.

The queries below are the exact text. Send one to `POST /api/screen`, or try it on the command line:

```sh
npm run screen -- query "RSI < 35 AND Price > DMA 200"
```

## On prices alone

### Near 52W High Leaders

Within 3% of the 52-week high, on more volume than usual.

```
% from 52w High > -3 AND Volume > Avg Volume 20D
```

`near-52w-high-leaders`: universe `nifty500`, highest `% from 52w High` first.

### Golden Cross

The 50-day average is above the 200-day average and the price above both, however long ago they crossed.

```
DMA 50 > DMA 200 AND Price > DMA 50 AND RSI between 50 and 70
```

`golden-cross`: universe `nifty500`, highest `% from 52w High` first.

### Momentum 6M

Up more than 20% in six months, and above the 200-day average.

```
Return 6M > 20 AND Price > DMA 200
```

`momentum-6m`: universe `nifty500`, highest `Return 6M` first.

**With fundamentals** the condition `AND Market Cap > 1000` joins the query. Until then it is left out, and the screen carries the badge "Modified".

### Volume Breakout

Up more than 3% in a day, on more than three times the usual volume.

```
Volume > 3 * Avg Volume 20D AND Return 1D > 3
```

`volume-breakout`: universe `nifty500`, highest `Volume vs 20D Avg` first.

### Oversold Quality

Sold off, but still above the 200-day average. That average is all that stands for quality here, since no fundamentals are tested.

```
RSI < 35 AND Price > DMA 200
```

`oversold-quality`: universe `nifty500`, lowest `RSI 14` first.

### Sector Leaders: Healthcare

The 10 stocks of the Nifty Healthcare Index nearest their 52-week high.

```
% from 52w High >= -100
```

`sector-leaders-healthcare`: universe `sector:Healthcare`, highest `% from 52w High` first, 10 rows.

The query is true for every stock whose distance from its high is known, so the order alone decides. For another sector,
clone the screen and change only its universe, for example to `sector:Financials`. `GET /api/universes` lists them all,
and `GET /api/sector-leaders` gives the leaders of all 11 sectors at once.

## With fundamentals

These need an import from Screener.in ([FUNDAMENTALS.md](FUNDAMENTALS.md)). Without one, running them gives the error
FIELD_NOT_AVAILABLE and not an empty result. They use only columns that the export has, and none whose meaning is not
verified.

### Quality Compounders (available data)

High returns on capital, little debt, and growing sales and earnings.

```
ROCE > 15 AND Avg ROE > 15 AND Debt to Market Cap < 0.5 AND Sales growth > 10 AND EPS growth 5Y > 10 AND Market Capitalization > 500
```

`quality-compounders-available-data`: universe `nifty500`, highest `ROCE` first.

### Value Quality

Cheaper than their industry for the profit they make, with high returns on capital and little debt.

```
Price to Earning < Industry PE AND Price to Earning > 0 AND ROCE > 18 AND Debt to Market Cap < 0.5 AND Market Capitalization > 500
```

`value-quality`: universe `nifty500`, lowest `Price to Earning` first.

### High Dividend Quality

A high dividend that the profit covers, from companies with good returns on capital and no sign of trouble.

```
Dividend yield > 3 AND ROCE > 15 AND Dividend Payout Ratio < 80 AND Altman Z Score > 1.8
```

`high-dividend-quality`: universe `nifty500`, highest `Dividend yield` first.

### Promoter + FII Accumulation

Promoters hold more than half, foreign institutions have bought, and the price is above its 200-day average.

```
Promoter holding > 50 AND Change in FII holding > 0 AND ROCE > 15 AND Close > DMA 200
```

`promoter-fii-accumulation`: universe `nifty500`, highest `Change in FII holding` first.

### Cash Generators

Cash comes in from the business and is left after investments, with good returns on capital and moderate debt.

```
Cash from operations last year > 0 AND Free cash flow > 0 AND ROCE > 15 AND Debt to Market Cap < 1
```

`cash-generators`: universe `nifty500`, highest `Free cash flow` first.

Banks and lenders hardly pass a limit on debt, since they live on borrowed money.

## Removed

Four screens of the first plan need fields that are not in Screener's list of export columns: Debt to equity, the ROE of the
latest year, growth of sales and profit over 3 and 5 years, and pledged shares. They could never run, so they are gone.

| Old screen | Lacks | In its place |
|---|---|---|
| Quality Compounders | ROE, Debt to equity, Sales growth 5Years, Profit growth 5Years | Quality Compounders (available data) |
| Value | Debt to equity | Value Quality |
| Low Debt Growth | Debt to equity, Profit growth 3Years, Pledged percentage | None that comes close |
| Quality Momentum | Debt to equity | None. With debt against market cap you can save your own: `ROCE > 15 AND Debt to Market Cap < 1 AND % from 52w High > -10 AND Price > DMA 200 AND Return 3M > 10` |

Debt to Market Cap is not Debt to equity. It sets debt against the price of the company on the stock market and not against its
own money in the books, so the same number means something else. Should an export have the missing columns after all, the old
queries run as they are.

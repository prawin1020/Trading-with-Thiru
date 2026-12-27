# Pre-built screens

`npm run db:setup` writes these screens from [config/screens.json](../config/screens.json) into the database, and
`GET /api/screens` lists them. They cannot be changed or deleted. To change one, make a copy of your own with
`POST /api/screens/<short name>/clone`.

The queries below are the exact text. Send one to `POST /api/screen`, or try it on the command line:

```sh
npm run screen -- query "RSI < 35 AND Price > DMA 200"
```

## Ready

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

**Pending:** the condition `Market Cap > 1000` joins the query once there are fundamentals (phase 5).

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

## Pending: these need fundamentals

They are stored with their full query, but the app has no fundamentals before phase 5. Until then, running one gives the
error FIELD_NOT_AVAILABLE and not an empty result.

### Quality Compounders

High returns on capital, little debt and five years of growth.

```
ROCE > 15 AND ROE > 15 AND Debt to equity < 0.5 AND Sales growth 5Years > 12 AND Profit growth 5Years > 15
```

`quality-compounders`: universe `nifty500`, highest `ROCE` first.

### Value

A low price for the profit, with high returns on capital and little debt.

```
Price to Earning < 15 AND ROCE > 18 AND Debt to equity < 0.5 AND Market Capitalization > 500
```

`value`: universe `nifty500`, lowest `Price to Earning` first.

### Low Debt Growth

Fast profit growth with hardly any debt, and promoters who hold more than half and have pledged little of it.

```
Debt to equity < 0.3 AND Profit growth 3Years > 20 AND Promoter holding > 50 AND Pledged percentage < 5
```

`low-debt-growth`: universe `nifty500`, highest `Profit growth 3Years` first.

### Quality Momentum

Good returns on capital and moderate debt, in an uptrend near the 52-week high.

```
ROCE > 15 AND Debt to equity < 1 AND % from 52w High > -10 AND Price > DMA 200 AND Return 3M > 10
```

`quality-momentum`: universe `nifty500`, highest `% from 52w High` first.

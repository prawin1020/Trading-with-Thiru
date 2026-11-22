# Trading Insights & Strategy — from Kirubakaran Rajendran (@tradewithkiru)

> **Status: PROVISIONAL.** YouTube rate-limited caption downloads from the cloud
> server, so this is built from **all 916 video titles** (both channels:
> @tradewithkiru and @Kirubakaran.Rajendran) plus **3 full transcripts**
> (2 trading-relevant). Each point is tagged:
> - **[T]** said in a transcript I read in full
> - **[TITLES]** inferred from recurring video topics, not yet verified in his own words
> - **[MINE]** my construction / parameter choice, not his
>
> Not financial advice. Backtest and paper-trade before risking capital.

---

## 1. Who he is and what he teaches

- 18 years trading, 9 years full-time; his recurring message is "watch risk: correct stop loss, correct position size, protect capital" **[T]**
- Content split (from 916 titles) **[TITLES]**:
  - **Rule-based / systematic strategies** – ORB, 10/20 EMA, VCP, Darvas Box, Modified SuperTrend, RSI divergence, Parabolic SAR, range/multi-year breakouts, momentum, dual-momentum (Nifty + Gold), pullbacks
  - **Options** – option selling (OTM, low-drawdown, weekend BTC selling, covered calls, straddles), directional buying with momentum filter, small-capital (10K/25K) setups
  - **Crypto & commodities** – BTC/ETH options on Delta Exchange, Gold/Silver (XAUUSD), funding-rate & liquidation-data trades
  - **Automation & AI** – algo platforms, no-code automation, AI screeners
  - **Psychology** – FOMO, fear, overconfidence/confirmation bias, ego, discipline, "don't average down"
  - **Data studies** – Nifty intraday vs overnight (25 yrs), best time to trade Nifty/BTC/Gold, BTC 7AM–12PM pattern, when to sell stocks

## 2. Core insights

1. **The disposition effect is why most traders lose.** People close a ₹2,000 profit quickly but hold a ₹2,000 loss hoping it recovers. He cites Kahneman (*Thinking, Fast and Slow*), the 1985 "disposition effect" study and a 1988 study of 10,000 brokerage accounts: winners were booked ~50% more often than losers, and the winners sold kept outperforming. **[T]**
2. **Win rate doesn't decide profitability.** SuperTrend / trend-following / breakout systems typically win only **40–45%** of the time, yet beat high-accuracy traders who cut profits short. **[T]**
3. **Pre-commit like Odysseus tied to the mast.** Decide **stop loss and target at entry**, then don't touch them. No "mental stop losses" because "operators hunt stops"; that's the emotional brain taking over. **[T]**
4. **Panic is a position-size problem.** If you panic, you're trading too many lots. Size so neither the climb nor the fall moves you emotionally; then you can follow your rules. **[T]**
5. **Don't buy on the news.** By the time news is on WhatsApp/Telegram the move is priced in; momentum builds *before* the news. **[T – partial, from the momentum video's opening]**
6. **Protect capital beyond trading** (emergency fund, health insurance), because one hospital bill can wipe out half a trading account. **[T]**
7. **Never average down a loser; let trends run; trade fewer, rule-based setups; automate execution to remove emotion.** **[TITLES]**

## 3. Strategy: "Rules-First Momentum Breakout" (swing, cash/futures)

This puts his principles together into one system. The setup types come from his video topics; the exact parameters are **[MINE]**, chosen to fit his low-win-rate, high-R:R philosophy.

**Universe & regime filter**
- Liquid stocks / index futures (or BTC, Gold). Trade longs only when the index is above its 200-EMA and its 50-EMA is above its 200-EMA. **[MINE; EMA regime is a recurring topic]**
- Pick from the strongest sectors (relative strength vs. Nifty). **[TITLES: "எந்த Sector Strong?"]**

**Setup**
- Price above 50-EMA, with the 10-EMA above the 20-EMA. **[TITLES: 10/20 EMA]**
- A tight base / contraction (VCP or Darvas box) of at least 3 weeks with falling volume. **[TITLES: VCP, Darvas]**

**Entry**
- Buy a daily close above the base high on volume at least 1.5× the 20-day average. **[MINE]**
- Skip it if the stock has already run more than 8% past the breakout. That's chasing news/FOMO. **[T insight #5, MINE threshold]**

**Stop loss (set at entry, never moved down)**
- Below the base low, or 1.5 × ATR(14), whichever is tighter. Place it as a real order, not a mental one. **[T insight #3]**

**Position size**
- Risk **0.5–1% of capital per trade**: shares = (capital × risk%) ÷ (entry − stop). **[T insight #4, MINE %]**
- Max 5 open positions and max 4% total open risk. **[MINE]**

**Exit (let winners run)**
- Book **one-third at 2R**, then trail the rest on a close below the 20-EMA (or SuperTrend). **[MINE; T insight #2]**
- No discretionary early exits on a green day. **[T insight #1]**

**Expectancy check**
- At a 40% win rate, average win 3R and average loss 1R: 0.4×3 − 0.6×1 = **+0.6R per trade**. This is the profile he describes. **[T]**

**Process rules**
- Write the rules before the session, and automate alerts/orders where possible. **[T + TITLES: automation]**
- Never average down. Stop trading for the day or week after 3 consecutive losses or a −3R drawdown. **[TITLES + MINE]**
- Journal every trade and review it against the disposition effect: did you exit a winner early, or hold a loser? **[MINE]**

## 4. What's still unverified

His specific option-selling rules, the ORB parameters, the BTC/Gold time-of-day patterns and the exact backtest numbers are all in videos I couldn't download. A full pass over the ~385 strategy-related videos would confirm or replace the **[MINE]** parameters above with his own.

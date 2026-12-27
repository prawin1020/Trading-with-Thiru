import { describe, expect, it } from 'vitest';
import type { Bar, Break } from '../src/market/adjust.ts';
import { computeIndicators, ema, rsi, type Indicators } from '../src/market/indicators.ts';
import { weekdays } from './fake-provider.ts';

/**
 * Three made-up symbols whose figures can be worked out on paper. Each trades on
 * the 322 weekdays from 1 October 2025 (day 0) to 24 December 2026 (day 321).
 * Counting back from day 321: 1W = 5 days, 1M = 22, 3M = 65, 6M = 131,
 * year to date = 256, 1Y = 261.
 */
const DAYS = weekdays('2025-10-01', '2026-12-24');
const LAST = DAYS.length - 1;
const TODAY = '2026-12-24';

const bar = (i: number, close: number, spread = 0, volume = 1_000): Bar => ({ date: DAYS[i]!, open: close, high: close + spread, low: close - spread, close, volume });
const series = (closeOn: (i: number) => number, spread = 0) => DAYS.map((_, i) => bar(i, closeOn(i), spread));

/** Nifty stood at 20,000 all along and gained 5% on the last day, so it gained 5% over every period. */
const NIFTY = DAYS.map((date, i) => ({ date, close: i === LAST ? 21_000 : 20_000 }));

const compute = (bars: Bar[], breaks: Break[] = []): Indicators => computeIndicators({ bars, breaks, prevClose: bars.at(-2)?.close ?? null, benchmark: NIFTY });
const near = (value: number) => expect.closeTo(value, 5);

it('counts the days as the comment above says', () => {
  const back = (date: string) => LAST - DAYS.indexOf(date);
  expect([LAST, ...['2026-12-17', '2026-11-24', '2026-09-24', '2026-06-24', '2025-12-31', '2025-12-24'].map(back)]).toEqual([321, 5, 22, 65, 131, 256, 261]);
});

describe('FLAT: closes at 100 every day, between 99 and 101', () => {
  it('has no momentum, no volatility and an ATR of 2', () => {
    expect(compute(series(() => 100, 1))).toEqual({
      date: TODAY, close: 100,
      ret1d: 0, ret1w: 0, ret1m: 0, ret3m: 0, ret6m: 0, retYtd: 0, ret1y: 0, ret3y: null, ret5y: null,
      dma20: 100, dma50: 100, dma100: 100, dma200: 100, ema20: 100, ema50: 100,
      rsi14: null, // Neither gains nor losses to compare.
      atr14: 2, volatility30d: 0, avgVolume20d: 1_000, volumeVs20d: 1,
      high52w: 101, high52wOn: TODAY, low52w: 99, low52wOn: TODAY,
      pctFrom52wHigh: near(-0.990099), // 100 / 101 - 1
      pctFrom52wLow: near(1.010101), // 100 / 99 - 1
      rsNifty3m: near(-5), rsNifty6m: near(-5),
      dma50Over200Cross: 0, ema20Over50Cross: 0, priceOver200Cross: 0, goldenCrossOn: null, deathCrossOn: null,
      historyFrom: '2025-10-01', unadjustedFields: null, unadjustedReason: null,
    });
  });
});

describe('RAMP: starts at 100 and gains 1 rupee a day, so it closes at 421', () => {
  const bars = series((i) => 100 + i, 0.5);
  bars[LAST]!.volume = 3_000;

  it('lags its averages by half their length, and only ever rises', () => {
    expect(compute(bars)).toEqual({
      date: TODAY, close: 421,
      ret1d: near(0.238095), // 421 / 420
      ret1w: near(1.201923), // 421 / 416
      ret1m: near(5.513784), // 421 / 399
      ret3m: near(18.258427), // 421 / 356
      ret6m: near(45.172414), // 421 / 290
      retYtd: near(155.151515), // 421 / 165
      ret1y: near(163.125), // 421 / 160
      ret3y: null, ret5y: null,
      // The mean of N consecutive numbers ending in 421 is 421 - (N - 1) / 2. An EMA settles at the same distance.
      dma20: near(411.5), dma50: near(396.5), dma100: near(371.5), dma200: near(321.5), ema20: near(411.5), ema50: near(396.5),
      rsi14: 100,
      atr14: near(1.5), // From yesterday's close, 1 below, to today's high, 0.5 above.
      volatility30d: near(0.085075), // The spread of 1/391, 1/392 ... 1/420, worked out separately.
      avgVolume20d: 1_100, // (19 x 1,000 + 3,000) / 20
      volumeVs20d: near(2.727273), // 3,000 / 1,100
      high52w: 421.5, high52wOn: TODAY, low52w: 159.5, low52wOn: '2025-12-24',
      pctFrom52wHigh: near(-0.118624), // 421 / 421.5 - 1
      pctFrom52wLow: near(163.949843), // 421 / 159.5 - 1
      rsNifty3m: near(13.258427), rsNifty6m: near(40.172414), // The returns above, less 5.
      dma50Over200Cross: 0, ema20Over50Cross: 0, priceOver200Cross: 0, goldenCrossOn: null, deathCrossOn: null,
      historyFrom: '2025-10-01', unadjustedFields: null, unadjustedReason: null,
    });
  });
});

describe('ZIGZAG: 100 on even days and 110 on odd ones, so it closes at 110', () => {
  it('swings around averages of 105', () => {
    expect(compute(series((i) => (i % 2 === 0 ? 100 : 110)))).toEqual({
      date: TODAY, close: 110,
      // An odd number of days back it stood at 100, an even number at 110.
      ret1d: near(10), ret1w: near(10), ret1m: near(0), ret3m: near(10), ret6m: near(10), retYtd: near(0), ret1y: near(10), ret3y: null, ret5y: null,
      dma20: 105, dma50: 105, dma100: 105, dma200: 105,
      // An EMA with weight w settles at 105 + 5w / (2 - w) on odd days: w = 2/21 gives 0.25, w = 2/51 gives 0.1.
      ema20: near(105.25), ema50: expect.closeTo(105.1, 4),
      // Wilder's average gain settles at 140/27 on odd days, the average loss at 130/27, and 140 / 270 is 51.85%.
      rsi14: near(51.851852),
      atr14: near(10),
      // Moves of +10% and -9.0909% lie 9.545455 to either side of their mean: 9.545455 x sqrt(30 / 29 x 252).
      volatility30d: near(154.119827),
      avgVolume20d: 1_000, volumeVs20d: 1,
      high52w: 110, high52wOn: TODAY, low52w: 100, low52wOn: '2026-12-23', pctFrom52wHigh: 0, pctFrom52wLow: near(10),
      rsNifty3m: near(5), rsNifty6m: near(5),
      // Yesterday the price was below DMA 200 and EMA 20 (104.75) below EMA 50 (104.9). Today both are above.
      dma50Over200Cross: 0, ema20Over50Cross: 1, priceOver200Cross: 1, goldenCrossOn: null, deathCrossOn: null,
      historyFrom: '2025-10-01', unadjustedFields: null, unadjustedReason: null,
    });
  });
});

describe('published examples', () => {
  // StockCharts ChartSchool prints both tables. Its inputs are rounded, so the last digit can differ.
  it('gives the RSI 14 of the ChartSchool example', () => {
    const closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.1, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28, 46, 46.03, 46.41, 46.22, 45.64];
    const expected = [70.46, 66.25, 66.48, 69.35, 66.29, 57.92];
    expect(expected.map((_, i) => rsi(closes.slice(0, 15 + i), 14))).toEqual(expected.map((value) => expect.closeTo(value, 1)));
  });

  it('gives the EMA 10 of the ChartSchool example', () => {
    const closes = [22.27, 22.19, 22.08, 22.17, 22.18, 22.13, 22.23, 22.43, 22.24, 22.29, 22.15, 22.39, 22.38, 22.61, 23.36, 24.05];
    const expected = [22.22, 22.21, 22.24, 22.27, 22.33, 22.52, 22.8];
    expect(expected.map((_, i) => ema(closes.slice(0, 10 + i), 10))).toEqual(expected.map((value) => expect.closeTo(value, 2)));
  });
});

describe('crossovers', () => {
  /** 100 for 300 days, so all averages stand at 100, then the given closes. */
  const after300Flat = (...closes: number[]) => {
    const start = DAYS.length - 300 - closes.length;
    return [...Array.from({ length: 300 }, () => 100), ...closes].map((close, i) => bar(start + i, close));
  };

  it('reports a golden cross on the day it happens, and its date afterwards', () => {
    // One close at 101 lifts DMA 50 by 0.02 but DMA 200 only by 0.005.
    expect(compute(after300Flat(101))).toMatchObject({ dma50Over200Cross: 1, priceOver200Cross: 1, ema20Over50Cross: 1, goldenCrossOn: TODAY, deathCrossOn: null });
    expect(compute(after300Flat(101, 101))).toMatchObject({ dma50Over200Cross: 0, priceOver200Cross: 0, ema20Over50Cross: 0, goldenCrossOn: '2026-12-23' });
  });

  it('reports a death cross in the same way', () => {
    expect(compute(after300Flat(99))).toMatchObject({ dma50Over200Cross: -1, priceOver200Cross: -1, ema20Over50Cross: -1, goldenCrossOn: null, deathCrossOn: TODAY });
    // Down 1, then up 10: DMA 50 stands at 100.18 and DMA 200 at 100.045.
    expect(compute(after300Flat(99, 110))).toMatchObject({ dma50Over200Cross: 1, goldenCrossOn: TODAY, deathCrossOn: '2026-12-23' });
  });
});

describe('the first day a figure exists', () => {
  it.each([
    ['atr14', 14], ['rsi14', 15], ['dma20', 20], ['ema20', 20], ['avgVolume20d', 20], ['volumeVs20d', 20], ['volatility30d', 31], ['dma50', 50], ['ema50', 50],
    ['ema20Over50Cross', 51], ['dma100', 100], ['dma200', 200], ['dma50Over200Cross', 201], ['priceOver200Cross', 201],
  ] as const)('%s needs %i days', (figure, days) => {
    const zigzag = series((i) => (i % 2 === 0 ? 100 : 110));
    expect(compute(zigzag.slice(-days))[figure]).toEqual(expect.any(Number));
    expect(compute(zigzag.slice(-days + 1))[figure]).toBeNull();
  });
});

describe('when something is missing', () => {
  it('leaves figures blank that a young stock cannot have', () => {
    const figures = compute(series((i) => 100 + i).slice(-30));
    expect(figures).toMatchObject({ dma20: near(411.5), ema20: near(411.5), rsi14: 100, high52w: 421, low52w: 392, historyFrom: '2026-11-13', unadjustedFields: null });
    expect(figures).toMatchObject({ dma50: null, ema50: null, volatility30d: null, ret3m: null, rsNifty3m: null, dma50Over200Cross: null });
  });

  it('copes with a stock on its first day', () => {
    expect(compute([bar(LAST, 100)])).toMatchObject({ close: 100, ret1d: null, dma20: null, rsi14: null, atr14: null, volumeVs20d: null, pctFrom52wHigh: 0, unadjustedFields: null });
  });

  it('blanks and names exactly the figures that a demerger distorts', () => {
    // The price halves 40 trading days before the end, after a demerger.
    const day = LAST - 40;
    const figures = compute(series((i) => (i < day ? 200 : 100), 1), [{ date: DAYS[day]!, reason: 'Demerger' }]);
    expect(figures.unadjustedFields!.split(',').sort()).toEqual(
      ['ret_3m', 'ret_6m', 'ret_ytd', 'ret_1y', 'dma_50', 'dma_100', 'dma_200', 'ema_50', 'high_52w', 'low_52w', 'pct_from_52w_high', 'pct_from_52w_low', 'rs_nifty_3m', 'rs_nifty_6m', 'dma_50_over_200_cross', 'ema_20_over_50_cross', 'price_over_dma_200_cross'].sort(),
    );
    expect(figures.unadjustedReason).toBe(`Demerger on ${DAYS[day]}`);
    expect(figures).toMatchObject({ ret3m: null, dma50: null, ema50: null, pctFrom52wHigh: null, rsNifty3m: null, priceOver200Cross: null });
    // Shorter windows lie wholly after it, and see only the new price.
    expect(figures).toMatchObject({ ret1d: 0, ret1w: 0, ret1m: 0, dma20: 100, ema20: 100, atr14: 2, volatility30d: 0, volumeVs20d: 1 });
  });

  it('gives no one-day return on the day of the demerger itself', () => {
    const figures = compute(series((i) => (i < LAST ? 200 : 100)), [{ date: TODAY, reason: 'Demerger' }]);
    expect(figures.ret1d).toBeNull();
    expect(figures.unadjustedFields).toContain('ret_1d');
  });

  it("uses the source's previous close, which is right even after a missing session", () => {
    const { ret1d } = computeIndicators({ bars: [bar(0, 90), bar(1, 105)], breaks: [], prevClose: 100, benchmark: NIFTY });
    expect(ret1d).toBeCloseTo(5, 10);
  });
});

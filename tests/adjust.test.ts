import { describe, expect, it } from 'vitest';
import { adjustForSplits, exactFactor, findBreaks, unadjustableActions, type Bar, type CorporateAction } from '../src/market/adjust.ts';

const bar = (date: string, open: number, high: number, low: number, close: number, volume: number): Bar => ({ date, open, high, low, close, volume });
const flat = (date: string, price: number): Bar => bar(date, price, price, price, price, 1_000);
const action = (exDate: string, actionType: string, purpose: string, adjustmentFactor = 1): CorporateAction => ({ exDate, actionType, purpose, adjustmentFactor });

// Real NSE prices and corporate-action records, fetched December 2026.
const KOTAK = [
  bar('2026-01-12', 2126.8, 2139.4, 2106, 2133.3, 2_544_087),
  bar('2026-01-13', 2126.9, 2144.4, 2120, 2132.6, 2_543_530),
  bar('2026-01-14', 426, 427.6, 418.8, 421, 10_818_517),
  bar('2026-01-16', 424, 427.6, 417.1, 418.2, 17_993_251),
];
const KOTAK_SPLIT = action('2026-01-14', 'SPLIT', 'Face Value Split (Sub-Division) - From Rs 5/- Per Share To Re 1/- Per Share', 0.2);
const VEDANTA = [
  bar('2026-04-28', 747, 757.95, 728.7, 739.3, 37_978_285),
  bar('2026-04-29', 745, 780, 732.2, 773.6, 54_738_724),
  bar('2026-04-30', 289.5, 292, 268.7, 271.55, 73_870_853),
  bar('2026-05-04', 277, 296, 274.95, 294.65, 86_297_119),
];
const VEDANTA_DEMERGER = action('2026-04-30', 'OTHER', 'Demerger');

describe('adjustForSplits', () => {
  it('restates prices and volume from before a split, and nothing from the ex-date on', () => {
    const { bars, ignored } = adjustForSplits(KOTAK, [KOTAK_SPLIT]);
    expect(bars[1]!.close).toBeCloseTo(426.52, 2);
    expect(bars[1]!.high).toBeCloseTo(428.88, 2);
    expect(bars[1]!.volume).toBeCloseTo(12_717_650, 0);
    expect(bars.slice(2)).toEqual(KOTAK.slice(2));
    expect(ignored).toEqual([]);
    expect(findBreaks(bars, [KOTAK_SPLIT])).toEqual([]);
  });

  it('handles a bonus on the most recent day', () => {
    const sbcl = [bar('2026-12-23', 1126.6, 1196.3, 1072.6, 1165.4, 319_711), bar('2026-12-24', 388.6, 404.5, 381.4, 385.4, 493_262)];
    const { bars } = adjustForSplits(sbcl, [action('2026-12-24', 'BONUS', 'Bonus 2:1', 0.3333)]);
    expect((bars[1]!.close / bars[0]!.close - 1) * 100).toBeCloseTo(-0.78, 1);
  });

  it('ignores a factor that the price contradicts', () => {
    // TVS Motor closed at these prices either side of a bonus paid in preference shares.
    const tvs = [flat('2025-08-22', 3294.6), flat('2025-08-25', 3284.7)];
    const bonus = action('2025-08-25', 'BONUS', 'Scheme Of Arrangement - Bonus Ncrps 4:1', 0.2);
    expect(adjustForSplits(tvs, [bonus])).toEqual({ bars: tvs, applied: [], ignored: [bonus] });
  });

  it('combines a split and a bonus that share an ex-date', () => {
    // Bajaj Finance did this on 16 June 2025. Neither factor alone explains the price.
    const both = [action('2025-06-16', 'BONUS', 'Bonus 4:1', 0.2), action('2025-06-16', 'SPLIT', 'From Rs 2 To Re 1', 0.5)];
    const { bars, applied, ignored } = adjustForSplits([flat('2025-06-13', 1000), flat('2025-06-16', 101)], both);
    expect(bars[0]!.close).toBeCloseTo(100, 6);
    expect(applied).toEqual([{ exDate: '2025-06-16', factor: expect.closeTo(0.1, 10), reason: 'Bonus 4:1; From Rs 2 To Re 1' }]);
    expect(ignored).toEqual([]);
  });

  it('compounds events on different dates', () => {
    const bars = [flat('2024-01-01', 1000), flat('2024-06-03', 500), flat('2025-06-02', 100)];
    const events = [action('2024-06-03', 'BONUS', 'Bonus 1:1', 0.5), action('2025-06-02', 'SPLIT', '5 for 1', 0.2)];
    expect(adjustForSplits(bars, events).bars.map((b) => b.close)).toEqual([100, 100, 100]);
  });

  it('recognises even a small bonus', () => {
    const { bars } = adjustForSplits([flat('2025-01-01', 110), flat('2025-01-02', 100)], [action('2025-01-02', 'BONUS', 'Bonus 1:10', 0.9091)]);
    expect(bars[0]!.close).toBeCloseTo(100, 10);
  });

  it('undoes the rounding in NSE\'s factors', () => {
    const cases = [[0.6667, 2 / 3], [0.3333, 1 / 3], [0.1667, 1 / 6], [0.9091, 10 / 11], [0.9615, 25 / 26], [0.5, 0.5], [0.05, 0.05], [1, 1], [10, 10]];
    for (const [rounded, exact] of cases) expect(exactFactor(rounded!)).toBeCloseTo(exact!, 12);
    expect(exactFactor(0.66669)).toBe(0.66669); // Another source may be more exact.
  });

  it('leaves the series alone when the event lies outside it', () => {
    for (const exDate of ['2026-01-12', '2025-01-01', '2026-02-01']) {
      const event = action(exDate, 'SPLIT', 'split', 0.2);
      expect(adjustForSplits(KOTAK, [event])).toEqual({ bars: KOTAK, applied: [], ignored: [] });
    }
  });
});

describe('findBreaks', () => {
  it('reports a demerger once, although it is also a large opening gap', () => {
    expect(findBreaks(VEDANTA, [VEDANTA_DEMERGER])).toEqual([{ date: '2026-04-30', reason: 'Demerger' }]);
  });

  it('reports a collapse that NSE has no corporate action for', () => {
    expect(findBreaks(KOTAK, [])).toEqual([{ date: '2026-01-14', reason: '-80.0% opening gap with no recorded cause' }]);
  });

  it('takes a crash during the day for what it is', () => {
    expect(findBreaks([flat('2026-01-01', 100), bar('2026-01-02', 97, 98, 40, 45, 1_000)], [])).toEqual([]);
  });

  it('goes by the close when NSE sends no opening price', () => {
    expect(findBreaks([flat('2026-01-01', 100), bar('2026-01-02', 0, 101, 99, 100, 1_000)], [])).toEqual([]);
  });

  it('accepts ordinary volatility', () => {
    expect(findBreaks([flat('2026-01-01', 100), flat('2026-01-02', 80), flat('2026-01-05', 96)], [])).toEqual([]);
  });
});

it('treats payouts and meetings as harmless but never an unknown event', () => {
  const purposes = ['Annual General Meeting', 'Buy Back', 'Buyback', 'Distribution', 'Demerger', 'Rights 1:15 @ Premium Rs 1247/-', 'Something New'];
  const flagged = unadjustableActions(purposes.map((purpose) => action('2026-01-01', 'OTHER', purpose)));
  expect(flagged.map((b) => b.reason)).toEqual(['Demerger', 'Rights 1:15 @ Premium Rs 1247/-', 'Something New']);
});

it('judges every event in a line, whatever type NSE gives the whole', () => {
  const lines = [
    ['OTHER', 'Interim Divdend - Rs 2 Per Share'], // NSE's own spelling, AEGISLOG in 2022.
    ['DIVIDEND', 'Interimdividend - Re 0.50 Per Share'], // LTFOODS in 2025
    ['DIVIDEND', 'Annual General Meeting/Dividend - Rs 5/- Per Share'],
    ['DIVIDEND', 'Dividend - Rs 5 Per Share & Special Dividend Rs 2 Per Share'],
    ['DIVIDEND', 'Dividend - Rs 0.06 Per Unit/Interest Amount - Rs 2.45 Per Unit/Repayment Of Spv Debt - Rs 2.56 Per Unit/Fd And Income Tax Refund- 0.03'], // BIRET
    ['DIVIDEND', 'Dividend-Rs 4.61/Interest Amount-Rs 0.32'], // MINDSPACE
    ['OTHER', 'Distribution Rs 5 Per Unit Comprising Of Interest Amount - Rs 2.30 Per Unit/Repayment Of Spv Debt - Rs 2.66 Per Unit'],
    ['DIVIDEND', 'Dividend - Rs 5 Per Share/Demerger'],
    ['DIVIDEND', 'Dividend - Rs 5 Per Share/Sub-Division From Rs 10/- Per Share To Rs 2/- Per Share'],
    ['OTHER', 'Annual General Meeting/Rights 1:8 @ Premium Rs 192/-'],
  ];
  const flagged = unadjustableActions(lines.map(([type, purpose]) => action('2026-01-01', type!, purpose!)));
  expect(flagged.map((b) => b.reason)).toEqual(lines.slice(-3).map(([, purpose]) => purpose));
});

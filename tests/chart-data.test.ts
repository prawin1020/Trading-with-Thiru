import { describe, expect, it } from 'vitest';
import type { HistoryAnswer } from '../src/api/types.ts';
import { aboutLongAverage, marksOf, stretches } from '../src/ui/stock/chart-data.ts';

type Prices = HistoryAnswer['prices'];

const DAYS = ['2026-06-01', '2026-06-02', '2026-06-03', '2026-06-04', '2026-06-05', '2026-06-08'];
const prices = (dma200: (number | null)[] = []): Prices => DAYS.map((date, i) => ({ date, close: 100 + i, dma_50: null, dma_200: dma200[i] ?? null }));
const action = (ex_date: string, type: string, purpose = '') => ({ ex_date, type, purpose });
const adjustment = (ex_date: string, status: string, reason = '') => ({ ex_date, status, reason, factor: status === 'applied' ? 0.5 : null });

describe('marksOf', () => {
  const marks = (corporate_actions: HistoryAnswer['corporate_actions'], adjustments: HistoryAnswer['adjustments'] = []) => marksOf({ prices: prices(), corporate_actions, adjustments });

  it('puts one mark on a day, whatever happened on it', () => {
    expect(marks([action('2026-06-03', 'BONUS'), action('2026-06-03', 'SPLIT'), action('2026-06-05', 'DIVIDEND')], [adjustment('2026-06-03', 'applied')])).toEqual([
      { date: '2026-06-03', text: 'Bonus + Split', kind: 'share count' },
      { date: '2026-06-05', text: 'Dividend', kind: 'dividend' },
    ]);
  });

  it('names what makes prices incomparable', () => {
    const adjustments = [adjustment('2026-06-02', 'unadjusted', 'Demerger'), adjustment('2026-06-04', 'unadjusted', 'Rights 2:21 @ Premium Rs 748/-'), adjustment('2026-06-08', 'unadjusted', '-31.2% opening gap with no recorded cause')];
    expect(marks([action('2026-06-02', 'DIVIDEND')], adjustments)).toEqual([
      { date: '2026-06-02', text: 'Dividend + Demerger', kind: 'break' },
      { date: '2026-06-04', text: 'Rights', kind: 'break' },
      { date: '2026-06-08', text: 'Jump', kind: 'break' },
    ]);
  });

  it('moves the mark of a day without a price to the next one, and leaves out what lies outside the chart', () => {
    expect(marks([action('2026-06-06', 'SPLIT')])).toEqual([{ date: '2026-06-08', text: 'Split', kind: 'share count' }]);
    expect(marks([action('2026-05-29', 'SPLIT'), action('2026-06-01', 'SPLIT'), action('2026-06-09', 'SPLIT')])).toEqual([]);
  });

  it('does not mark meetings and buybacks, or a factor that was not used', () => {
    expect(marks([action('2026-06-03', 'OTHER', 'Annual General Meeting')], [adjustment('2026-06-03', 'ignored', 'Bonus 4:1 (factor 0.2)')])).toEqual([]);
  });
});

describe('stretches', () => {
  it('draws nothing where a value is missing', () => {
    expect(stretches(prices([1, 2, null, null, 5, 6]), 'dma_200', []).map((stretch) => stretch.map(({ value }) => value))).toEqual([[1, 2], [5, 6]]);
    expect(stretches(prices(), 'dma_200', [])).toEqual([]);
  });

  it('leaves a gap before a break, so that a demerger does not look like a crash', () => {
    expect(stretches(prices(), 'close', ['2026-06-04']).map((stretch) => stretch.map(({ date }) => date))).toEqual([DAYS.slice(0, 3), DAYS.slice(3)]);
    expect(stretches(prices(), 'close', [])).toHaveLength(1);
  });
});

describe('aboutLongAverage', () => {
  const about = (dma200: (number | null)[], adjustments: HistoryAnswer['adjustments'] = []) => aboutLongAverage({ prices: prices(dma200), adjustments, history_from: '2025-09-22' });

  it('gives the right reason for a missing average, and none if it is complete', () => {
    expect(about([1, 2, 3, 4, 5, 6])).toBeUndefined();
    expect(about([null, null, 3, 4, 5, 6])).toBe('DMA 200 begins on 3 Jun 2026, because the database holds prices only from 22 Sep 2025 on.');
    expect(about([])).toBe('DMA 200 needs 200 trading days, and the database holds prices only from 22 Sep 2025 on.');
    expect(about([1, 2, null, null, null, null], [adjustment('2026-06-03', 'unadjusted', 'Demerger')])).toBe('The averages are blank for as long as 3 Jun 2026 lies within their days, since earlier prices do not compare with later ones.');
    // A break that the average has already left behind is not the reason for its late start.
    expect(about([null, null, null, null, 5, 6], [adjustment('2026-06-05', 'unadjusted', 'Demerger')])).toContain('DMA 200 begins on 5 Jun 2026');
  });
});

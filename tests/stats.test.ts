import { describe, expect, it } from 'vitest';
import type { Bar } from '../src/market/adjust.ts';
import { addDays, addMonths } from '../src/market/dates.ts';
import { movingAverage, returnSince } from '../src/market/stats.ts';

const bar = (date: string, close: number, volume = 1): Bar => ({ date, open: close, high: close, low: close, close, volume });
const bars = [bar('2026-01-05', 80, 10), bar('2026-01-06', 100, 20), bar('2026-01-09', 125, 30), bar('2026-01-12', 110, 60)];
const demerger = { date: '2026-01-09', reason: 'Demerger' };

describe('returnSince', () => {
  it('starts from the last trading day on or before the requested date', () => {
    expect(returnSince(bars, '2026-01-08', [])).toMatchObject({ from: '2026-01-06', value: expect.closeTo(10, 10) });
    expect(returnSince(bars, '2026-01-09', [])).toMatchObject({ from: '2026-01-09', value: expect.closeTo(-12, 10) });
  });

  it('has no answer from before the history begins', () => {
    expect(returnSince(bars, '2026-01-04', [])).toBeUndefined();
    expect(returnSince([], '2026-01-04', [])).toBeUndefined();
  });

  it('is distorted only by a break after its base date', () => {
    expect(returnSince(bars, '2026-01-06', [demerger])!.distortedBy).toEqual([demerger]);
    expect(returnSince(bars, '2026-01-09', [demerger])!.distortedBy).toEqual([]);
  });
});

describe('movingAverage', () => {
  it('averages the most recent days of price or volume', () => {
    expect(movingAverage(bars, 2, [])).toEqual({ value: 117.5, from: '2026-01-09', distortedBy: [] });
    expect(movingAverage(bars, 4, [], 'volume')!.value).toBe(30);
  });

  it('refuses to average fewer days than asked for', () => {
    expect(movingAverage(bars, 5, [])).toBeUndefined();
  });

  it('is distorted only by a break inside its window', () => {
    expect(movingAverage(bars, 3, [demerger])!.distortedBy).toEqual([demerger]);
    expect(movingAverage(bars, 2, [demerger])!.distortedBy).toEqual([]);
  });
});

describe('calendar arithmetic', () => {
  it.each([
    ['2026-05-31', -3, '2026-02-28'],
    ['2024-03-31', -1, '2024-02-29'],
    ['2026-01-15', -2, '2025-11-15'],
    ['2026-12-24', -12, '2025-12-24'],
  ])('%s %i months -> %s', (date, months, expected) => {
    expect(addMonths(date, months)).toBe(expected);
  });

  it('crosses month and year ends by day', () => {
    expect(addDays('2026-01-03', -7)).toBe('2025-12-27');
  });
});

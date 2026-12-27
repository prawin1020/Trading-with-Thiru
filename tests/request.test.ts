import { describe, expect, it } from 'vitest';
import { readScreen, type ScreenTexts } from '../src/screen/request.ts';
import { findUniverse, UNIVERSES } from '../src/screen/universe.ts';
import { vocabulary } from './query-fixture.ts';

const read = (texts: Partial<ScreenTexts>) => readScreen({ query: 'RSI > 50', ...texts }, vocabulary);
function accepted(texts: Partial<ScreenTexts>) {
  const result = read(texts);
  if (!result.ok) throw new Error(result.problems[0]!.message);
  const { query, universe, ...rest } = result.screen;
  return { query: query.canonical, universe: universe.id, ...rest };
}
function refused(texts: Partial<ScreenTexts>) {
  const result = read(texts);
  if (result.ok) throw new Error('It was accepted');
  return result.problems;
}

describe('a screen request', () => {
  it('needs only a query', () => {
    expect(accepted({})).toEqual({ query: 'RSI 14 > 50', universe: 'nifty500', columns: ['Close', 'RSI 14', '% from 52w High'], sort: { field: '% from 52w High', direction: 'desc' }, unavailable: [] });
  });

  it('shows by default what the query and the order are about, but not what every row has anyway', () => {
    expect(accepted({ query: 'Price > 200 DMA AND Sector = Pharma AND Symbol != M&M AND Index = Nifty 50', sort: { field: '6M Return' } }).columns).toEqual(['Close', 'DMA 200', 'Index', 'Return 6M']);
  });

  it('knows fields by any alias, in columns and in the order', () => {
    expect(accepted({ columns: ['rsi', 'RSI 14', 'Sector', 'price'], sort: { field: 'volume spike', direction: 'asc' } })).toMatchObject({ columns: ['RSI 14', 'Sector', 'Close'], sort: { field: 'Volume vs 20D Avg', direction: 'asc' } });
    expect(accepted({ columns: [] }).columns).toEqual([]);
  });

  it('reports everything that is wrong with it at once, and where', () => {
    expect(refused({ query: 'ROCEE > 5', universe: 'nifty5', columns: ['Close', 'Clse'], sort: { field: 'Indx' } })).toEqual([
      { code: 'UNKNOWN_FIELD', in: 'query', message: 'Unknown field "ROCEE".', position: 0, length: 5, expected: 'a field name', suggestion: 'Did you mean ROCE?' },
      { code: 'UNKNOWN_UNIVERSE', in: 'universe', message: 'Unknown universe "nifty5".', position: 0, length: 6, expected: 'the id of a universe', suggestion: 'Did you mean nifty50 or nifty500?' },
      { code: 'UNKNOWN_FIELD', in: 'sort.field', message: 'Unknown field "Indx".', position: 0, length: 4, expected: 'a field name', suggestion: 'Did you mean Index?' },
      { code: 'UNKNOWN_FIELD', in: 'columns[1]', message: 'Unknown field "Clse".', position: 0, length: 4, expected: 'a field name', suggestion: 'Did you mean Close?' },
    ]);
  });

  it('is understood although a field has no data yet', () => {
    const { unavailable, ...rest } = accepted({ query: 'ROCE > 22 AND Close > 5', columns: ['PE', 'Turnover'], sort: { field: 'ROE' } });
    expect(rest).toMatchObject({ query: 'ROCE > 22 AND Close > 5', columns: ['Price to Earning', 'Turnover'], sort: { field: 'ROE' } });
    expect(unavailable.map((problem) => [problem.in, problem.message])).toEqual([
      ['query', 'FIELD_NOT_AVAILABLE: ROCE (fundamentals not loaded, Phase 5)'],
      ['sort.field', 'FIELD_NOT_AVAILABLE: ROE (fundamentals not loaded, Phase 5)'],
      ['columns[0]', 'FIELD_NOT_AVAILABLE: Price to Earning (fundamentals not loaded, Phase 5)'],
      ['columns[1]', "FIELD_NOT_AVAILABLE: Turnover (not stored, because NSE's nightly bulk quote leaves it out)"],
    ]);
  });

  it('cannot be ordered by a field that holds a list', () => {
    expect(refused({ sort: { field: 'index membership' } })).toMatchObject([{ code: 'TYPE_MISMATCH', in: 'sort.field', suggestion: 'Sort by Symbol instead' }]);
  });

  it.each(['close; DROP TABLE symbols', '1', '(SELECT 1)', 'i.close', "'", '', 'constructor'])('has no order by %j', (name) => {
    expect(refused({ sort: { field: name } })).toMatchObject([{ code: 'UNKNOWN_FIELD', in: 'sort.field' }]);
    expect(refused({ columns: [name] })).toMatchObject([{ code: 'UNKNOWN_FIELD', in: 'columns[0]' }]);
  });
});

describe('a universe', () => {
  it.each([
    ['nifty500', 'nifty500', 'Nifty 500'],
    ['Nifty 50', 'nifty50', 'Nifty 50'],
    ['ALL', 'all', null],
    ['sector:Healthcare', 'sector:Healthcare', 'Nifty Healthcare Index'],
    ['Sector: healthcare', 'sector:Healthcare', 'Nifty Healthcare Index'],
    ['sector:Nifty Pharma', 'sector:Pharma', 'Nifty Pharma'],
    ['sector:defence', 'sector:Defence', 'Nifty India Defence'],
    ['sector:Nifty500 Healthcare', 'sector:Nifty500 Healthcare', 'Nifty500 Healthcare'],
  ])('%s', (typed, id, index) => expect(findUniverse(typed)).toMatchObject({ id, index }));

  it('has an id of its own, by which it is found again', () => {
    expect(new Set(UNIVERSES.map(({ id }) => id)).size).toBe(UNIVERSES.length);
    for (const universe of UNIVERSES) expect(findUniverse(universe.id)).toBe(universe);
  });

  it.each([
    ['sector:Helthcare', 'Did you mean sector:Healthcare?'],
    ['microcap', 'Known are nifty50, nifty100, nifty200, nifty500, midcap150, smallcap250, all, and sectors such as sector:Healthcare'],
    ['', 'Known are nifty50'],
  ])('%j is unknown, with help', (universe, suggestion) => {
    expect(refused({ universe })[0]).toMatchObject({ code: 'UNKNOWN_UNIVERSE', suggestion: expect.stringContaining(suggestion) });
  });
});

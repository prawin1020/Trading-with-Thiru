import { describe, expect, it, onTestFinished } from 'vitest';
import { openDatabase, type Db } from '../src/db/client.ts';
import { industryOf } from '../src/market/sectors.ts';
import type { Condition, Value } from '../src/query/ast.ts';
import { FIELDS } from '../src/query/fields.ts';
import { LIMITS } from '../src/query/parser.ts';
import { print } from '../src/query/print.ts';
import { compile } from '../src/screen/compile.ts';
import type { FieldValue } from '../src/screen/engine.ts';
import { recordIssues } from '../src/sync/store.ts';
import { compare, field, isIn, num, randomNumbers, randomQueries, text, vocabulary } from './query-fixture.ts';
import { addStocks, addTradingDays, evaluate, parse, PROPERTIES, screen, symbols, TODAY, trendOfPhase2, YESTERDAY, type Figures, type TestStock } from './screen-fixture.ts';
import { setMembers, testDatabase } from './test-database.ts';

const available = FIELDS.filter(({ available }) => available === 'true');

async function database(stocks: Record<string, TestStock>): Promise<Db> {
  const db = await testDatabase();
  await addTradingDays(db, YESTERDAY, TODAY);
  await addStocks(db, stocks);
  return db;
}

describe('the values of the fields', () => {
  it('each come from a place of their own', async () => {
    const figures = Object.fromEntries(Object.values(PROPERTIES).map((property, i) => [property, 1_000 + i]));
    const db = await database({ ONE: { figures, industry: 'Metals & Mining', indices: ['Nifty Metal', 'Nifty 50'] } });
    const { rows } = await screen(db, 'Close > 0', { columns: available.map(({ name }) => name) });
    expect(rows[0]!.values).toEqual({
      ...Object.fromEntries(Object.keys(PROPERTIES).map((name, i) => [name, 1_000 + i])),
      '% from DMA 200': (figures.close! / figures.dma200! - 1) * 100,
      Symbol: 'ONE', 'Company Name': 'ONE Ltd.', Sector: 'Metals', Industry: 'Metals & Mining', Index: ['Nifty 50', 'Nifty 500', 'Nifty Metal'],
    });
    expect(rows[0]).toMatchObject({ symbol: 'ONE', company: 'ONE Ltd.', sector: 'Metals', asOf: TODAY, stale: false });
  });

  it('are those of the newest day', async () => {
    const db = await database({ ONE: { figures: { close: 120, rsi14: 60 } } });
    const { rsi14, close, date, ...rest } = await db.indicator.findFirstOrThrow();
    await db.indicator.create({ data: { ...rest, date: YESTERDAY, close: close - 20, rsi14: 40 } });
    expect((await screen(db, 'RSI > 50', { columns: ['Close', 'RSI 14'] })).rows).toMatchObject([{ asOf: date, values: { Close: 120, 'RSI 14': rsi14 } }]);
  });
});

describe('the meaning of a query', () => {
  // The same conditions, once as SQL and once worked out by a few lines of JavaScript.
  it('is the same for 1,500 random queries on random stocks as without SQL', async () => {
    const random = randomNumbers(7);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
    const values = vocabulary.values;
    const industries = ['Healthcare', 'Power', 'Financial Services', 'Information Technology', 'Oil Gas & Consumable Fuels'];
    const names = [...values.Symbol!.entries.map(({ name }) => name), ...Array.from({ length: 33 }, (_, i) => `S${i}`)];
    const stocks = Object.fromEntries(names.map((name): [string, TestStock] => {
      const figure = (property: string) => (!['open', 'high', 'low', 'close', 'volume'].includes(property) && random() < 0.15 ? null : pick([0, 1, -5, 2.5, 50, 100, 0.125, 7]));
      const figures = Object.fromEntries(Object.values(PROPERTIES).map((property) => [property, figure(property)])) as Figures;
      return [name, { figures, industry: pick(industries), indices: ['Nifty 50', 'Nifty Pharma', 'Nifty500 Healthcare'].filter(() => random() < 0.4) }];
    }));
    const db = await database(stocks);
    const known = (name: string, stock: TestStock): Record<string, FieldValue> => ({
      ...Object.fromEntries(Object.entries(PROPERTIES).map(([fieldName, property]) => [fieldName, (stock.figures as Record<string, number | null>)[property]!])),
      Symbol: name,
      'Company Name': `${name} Ltd.`,
      Industry: stock.industry!,
      Sector: [...['Healthcare', 'Power', 'Financials', 'Information Technology', 'Oil & Gas'].filter((sector) => industryOf(sector) === stock.industry), ...(stock.indices!.includes('Nifty Pharma') ? ['Pharma'] : [])],
      Index: ['Nifty 500', ...stock.indices!],
    });
    const lists = new Map(Object.entries(stocks).map(([name, stock]) => [name, known(name, stock)]));

    const next = randomQueries(random, Object.keys(PROPERTIES));
    const fieldsOf = (node: Condition | Value): string[] => (node.type === 'field' ? [node.name] : Object.values(node).flatMap((part) => (typeof part === 'object' ? [part].flat().flatMap(fieldsOf) : [])));
    const seen = { matched: 0, missing: 0, noResult: 0 };
    for (let i = 0; i < 1_500; i++) {
      const ast = next();
      const used = fieldsOf(ast);
      if (print(ast).depth > LIMITS.depth || used.length === 0) continue;
      const uses = used.map((name) => ({ field: vocabulary.fields.get(name)!, position: 0, length: 0 }));
      const needsUnloadedList = JSON.stringify(ast).includes('Nifty Financial Services 25/50');
      if (needsUnloadedList) continue;
      const result = await screen(db, { ast, canonical: '', fields: uses }, { sort: { field: 'Symbol', direction: 'asc' } });

      const answers = [...lists].map(([name, stockValues]) => ({ name, answer: evaluate(ast, stockValues), complete: used.every((one) => stockValues[one] !== null) }));
      const matching = answers.filter(({ answer }) => answer).map(({ name }) => name);
      const incomplete = answers.filter(({ answer, complete }) => !answer && !complete).length;
      const noResult = answers.filter(({ answer, complete }) => answer === null && complete).length;
      expect([...symbols(result)].sort(), print(ast).text).toEqual(matching.sort());
      expect(result, print(ast).text).toMatchObject({ matched: matching.length, tested: names.length - incomplete - noResult, stocks: names.length, excluded: { stale: 0, noResult } });
      seen.matched += matching.length;
      seen.missing += incomplete;
      seen.noResult += noResult;
    }
    expect(Math.min(seen.matched, seen.missing, seen.noResult), JSON.stringify(seen)).toBeGreaterThan(200); // Or the comparison above would have been easy.
  });

  it('divides whole numbers without rounding', async () => {
    const db = await database({ ONE: { figures: { volume: 3, close: 7 } } });
    expect((await screen(db, 'Volume / (Volume + Volume) = 0.5 AND 1 / 2 * Close = 3.5 AND 7 / 2 = Close / 2')).matched).toBe(1);
  });

  it('holds at the limits of the language', async () => {
    const db = await database({ ONE: { figures: { close: 499 }, indices: ['Nifty Pharma'] } });
    const longest = `Close = ${Array.from({ length: LIMITS.operands - 1 }, () => 1).join('+')}`;
    expect((await screen(db, longest)).matched).toBe(1);
    const nested = Array.from({ length: LIMITS.operands - 1 }).reduce<Value>((inner) => ({ type: 'arithmetic', operator: '+', left: num(1), right: inner }), num(0));
    const { ast, ...rest } = await parse(db, 'Close > 1');
    expect((await screen(db, { ...rest, ast: { version: 1, ...compare(field('Close'), '=', nested) } })).matched).toBe(1);
    expect((await screen(db, Array.from({ length: LIMITS.conditions }, () => 'Close > 5').join(' AND '))).matched).toBe(1);
    expect((await screen(db, Array.from({ length: LIMITS.conditions }, () => 'Sector IN (Healthcare, Pharma)').join(' OR '))).matched).toBe(1);
    expect((await screen(db, `${'NOT '.repeat(LIMITS.depth)}Close > 5`)).matched).toBe(1);
  });
});

describe('the trend screen', () => {
  const QUERY = 'Close > DMA 200 AND % from 52w High > -5 AND RSI between 50 and 70';

  it('gives what the hand-written SQL of Phase 2 gave', async () => {
    const random = randomNumbers(46);
    const between = (low: number, high: number) => low + random() * (high - low);
    const stocks = Object.fromEntries(Array.from({ length: 500 }, (_, i): [string, TestStock] => {
      const figures = { close: 100, dma200: random() < 0.05 ? null : between(70, 105), pctFrom52wHigh: random() < 0.03 ? null : between(-9, 0), rsi14: between(40, 80) };
      return [`S${i}`, { figures, ...(random() < 0.02 && { date: YESTERDAY }) }];
    }));
    const db = await database(stocks);
    const { rows, tested } = await trendOfPhase2(db, 'Nifty 500', TODAY);
    const result = await screen(db, QUERY, { columns: ['Close', 'DMA 200', '% from 52w High', 'RSI 14'] });
    expect(result.rows.map(({ symbol, values }) => [symbol, ...Object.values(values)])).toEqual(rows);
    expect(result).toMatchObject({ matched: rows.length, tested });
    expect([rows.length > 50, tested < 480]).toEqual([true, true]);
  });

  it.each([
    [{}, true], [{ rsi14: 50 }, true], [{ rsi14: 70 }, true], [{ rsi14: 49.99 }, false], [{ rsi14: 70.01 }, false], [{ dma200: 100 }, false], [{ pctFrom52wHigh: -5 }, false], [{ pctFrom52wHigh: -4.99 }, true],
  ])('takes %j at its exact limits: %s', async (figures, matches) => {
    const db = await database({ ONE: { figures: { close: 100, dma200: 90, pctFrom52wHigh: -2, rsi14: 60, ...figures } } });
    expect((await screen(db, QUERY)).matched).toBe(matches ? 1 : 0);
  });
});

describe('Sector, Industry and Index', () => {
  const stocks = {
    SUNPHARMA: { industry: 'Healthcare', indices: ['Nifty Pharma', 'Nifty Healthcare Index'], figures: {} },
    APOLLOHOSP: { industry: 'Healthcare', indices: ['Nifty Healthcare Index'], figures: {} },
    SBIN: { industry: 'Financial Services', indices: ['Nifty Bank', 'Nifty PSU Bank'], figures: {} },
    LICI: { industry: 'Financial Services', figures: {} },
    NTPC: { industry: 'Power', figures: {} },
  };
  it.each([
    ['Sector = Financials', ['LICI', 'SBIN']],
    ['Industry = Financial Services', ['LICI', 'SBIN']],
    ['Sector = Bank', ['SBIN']],
    ['Sector = Pharma', ['SUNPHARMA']],
    ['Sector = Healthcare', ['APOLLOHOSP', 'SUNPHARMA']],
    ['Sector IN (Pharma, Power)', ['NTPC', 'SUNPHARMA']],
    ['Sector IN (Pharma, Healthcare)', ['APOLLOHOSP', 'SUNPHARMA']],
    ['Sector != Pharma', ['APOLLOHOSP', 'LICI', 'NTPC', 'SBIN']],
    ['Sector NOT IN (Pharma, Financials)', ['APOLLOHOSP', 'NTPC']],
    ['Index = Nifty 500', ['APOLLOHOSP', 'LICI', 'NTPC', 'SBIN', 'SUNPHARMA']],
    ['Index = Nifty PSU Bank OR Symbol = NTPC', ['NTPC', 'SBIN']],
    ['Index IN (Nifty Bank, Nifty Pharma)', ['SBIN', 'SUNPHARMA']],
    ['Index != Nifty Healthcare Index', ['LICI', 'NTPC', 'SBIN']],
    ['Company Name = LICI Ltd.', ['LICI']],
  ])('%s', async (query, expected) => {
    expect(symbols(await screen(await database(stocks), query, { sort: { field: 'Symbol', direction: 'asc' } }))).toEqual(expected);
  });

  it('looks at a stock’s present indices only', async () => {
    const db = await database(stocks);
    await db.constituentMembership.updateMany({ where: { symbol: 'SUNPHARMA', index: { name: 'Nifty Pharma' } }, data: { validTo: TODAY } });
    expect((await screen(db, 'Sector = Pharma')).matched).toBe(0);
    expect((await screen(db, 'Symbol = SUNPHARMA', { columns: ['Index'] })).rows[0]!.values.Index).toEqual(['Nifty 500', 'Nifty Healthcare Index']);
  });

  it('refuses to answer when the list it needs was never loaded', async () => {
    const db = await database(stocks);
    await expect(screen(db, 'Sector = Defence OR Close > 5')).rejects.toThrow('The member list of Nifty India Defence is not loaded');
    await expect(screen(db, 'NOT Index IN (Nifty 50, Nifty IT)')).rejects.toThrow('The member list of Nifty 50 and Nifty IT is not loaded');
    await expect(screen(db, 'Close > 5', { universe: 'midcap150' })).rejects.toThrow('The member list of Nifty Midcap 150 is not loaded');
  });

  it.each([
    ['nifty500', 5], ['Nifty 500', 5], ['all', 5], ['sector:Healthcare', 2], ['sector:pharma', 1], ['sector:Nifty PSU Bank', 1], ['SECTOR:bank', 1],
  ])('the universe %s has %i stocks', async (universe, stocksInIt) => {
    expect(await screen(await database(stocks), 'Close > 0', { universe })).toMatchObject({ stocks: stocksInIt, matched: stocksInIt });
  });

  it('knows from which day on the members of a universe are complete', async () => {
    const db = await database({ STAYS: { figures: {} }, LEFT: { figures: {}, indices: ['Nifty 50'] } });
    const since = async (universe: string) => (await screen(db, 'Close > 0', { universe })).membersKnownSince;
    await setMembers(db, { 'Nifty Bank': ['STAYS'] }, '2026-12-28');
    await db.constituentMembership.updateMany({ where: { symbol: 'LEFT' }, data: { validTo: '2026-12-28' } });
    expect([await since('nifty50'), await since('sector:Bank'), await since('all')]).toEqual([TODAY, '2026-12-28', '2026-12-28']);
    expect(symbols(await screen(db, 'Close > 0', { universe: 'all' }))).toEqual(['STAYS']);
  });
});

it('works out the distance from DMA 200, and is blank with the same reason when the average is', async () => {
  const db = await database({
    ABOVE: { figures: { close: 110, dma200: 100 } },
    BELOW: { figures: { close: 90, dma200: 100 } },
    YOUNG: { figures: { close: 90 } },
    DEMERGED: { figures: { unadjustedFields: 'dma_200', unadjustedReason: 'Demerger on 2026-04-30' } },
  });
  const sort = { field: '% from DMA 200', direction: 'asc' as const };
  const all = await screen(db, 'Close > 0', { columns: ['% from DMA 200'], sort });
  expect(all.rows.map((row) => [row.symbol, row.values['% from DMA 200']])).toEqual([['BELOW', expect.closeTo(-10, 9)], ['ABOVE', expect.closeTo(10, 9)], ['DEMERGED', null], ['YOUNG', null]]);
  const result = await screen(db, 'DMA 200 distance > 5% AND Close > DMA 200');
  expect(symbols(result)).toEqual(['ABOVE']);
  expect(result.excluded.details.map(({ reason }) => reason)).toEqual(['UNADJUSTED: Demerger on 2026-04-30, so there is no % from DMA 200, DMA 200', 'No % from DMA 200, DMA 200: the stock or the database has too little history for it']);
});

describe('stocks that are left out', () => {
  const stocks: Record<string, TestStock> = {
    FITS: { figures: { dma200: 90, rsi14: 60, pctFrom52wHigh: -1 } },
    FALLS: { figures: { dma200: 110, rsi14: 40, pctFrom52wHigh: -30 } },
    YOUNG: { figures: { rsi14: 60, pctFrom52wHigh: 0, historyFrom: '2026-10-01' } },
    DEMERGED: { figures: { rsi14: 60, unadjustedFields: 'dma_200,pct_from_52w_high', unadjustedReason: 'Demerger on 2026-04-30' } },
    BEHIND: { figures: { dma200: 90, rsi14: 60, pctFrom52wHigh: -2 }, date: YESTERDAY },
    NODATA: {},
  };
  const query = 'Close > DMA 200 AND RSI > 50 AND % from 52w High > -5';

  it('are counted for each field they lack, and explained', async () => {
    const result = await screen(await database(stocks), query);
    expect(symbols(result)).toEqual(['FITS']);
    expect(result).toMatchObject({ day: TODAY, matched: 1, tested: 2, stocks: 6, membersKnownSince: TODAY });
    expect(result.excluded).toEqual({
      stale: 2,
      missing: { 'DMA 200': 2, '% from 52w High': 1 },
      missingReasons: {
        'DMA 200': { 'UNADJUSTED: Demerger on 2026-04-30': 1, 'the stock or the database has too little history for it': 1 },
        '% from 52w High': { 'UNADJUSTED: Demerger on 2026-04-30': 1 },
      },
      noResult: 0,
      details: [
        { reason: 'STALE: prices complete only up to 2026-12-23', stale: true, asOf: YESTERDAY, symbols: ['BEHIND'] },
        { reason: 'STALE: no history loaded yet', stale: true, asOf: null, symbols: ['NODATA'] },
        { reason: 'UNADJUSTED: Demerger on 2026-04-30, so there is no DMA 200, % from 52w High', stale: false, asOf: TODAY, symbols: ['DEMERGED'] },
        { reason: 'No DMA 200: the stock or the database has too little history for it', stale: false, asOf: TODAY, symbols: ['YOUNG'] },
      ],
    });
    expect(result.warnings).toEqual(['2 stocks of 6 left out as STALE. Include stale stocks to see them, each with its own date']);
  });

  it('come back with include_stale, each with its own date, a flag and a warning', async () => {
    const result = await screen(await database(stocks), query, { includeStale: true });
    expect(result.rows.map(({ symbol, asOf, stale, notes }) => ({ symbol, asOf, stale, notes }))).toEqual([
      { symbol: 'FITS', asOf: TODAY, stale: false, notes: [] },
      { symbol: 'BEHIND', asOf: YESTERDAY, stale: true, notes: ['STALE: prices complete only up to 2026-12-23'] },
    ]);
    expect(result).toMatchObject({ matched: 2, tested: 3, excluded: { stale: 0, missing: { 'DMA 200': 3, 'RSI 14': 1, '% from 52w High': 2 } } });
    expect(result.excluded.details).toContainEqual({ reason: 'No Close, DMA 200, RSI 14, % from 52w High: there are no prices for it', stale: true, asOf: null, symbols: ['NODATA'] });
    expect(result.warnings).toEqual(['1 row of 2 STALE. Their figures are from older days, so this order compares prices of different days']);
  });

  it('do not include those that match without the missing figure', async () => {
    const result = await screen(await database(stocks), 'RSI > 50 OR Return 5Y > 100', { sort: { field: 'Symbol', direction: 'asc' } });
    expect(symbols(result)).toEqual(['DEMERGED', 'FITS', 'YOUNG']);
    expect(result).toMatchObject({ tested: 3, excluded: { missing: { 'Return 5Y': 1 } } });
  });

  it('are never matched by NOT or != either', async () => {
    const db = await database(stocks);
    for (const negated of ['NOT DMA 200 > 100', 'DMA 200 != 5', 'DMA 200 NOT BETWEEN 1 AND 2', 'DMA 200 NOT IN (5)']) expect((await screen(db, negated)).excluded.missing).toEqual({ 'DMA 200': 2 });
    expect(symbols(await screen(db, 'NOT DMA 200 > 100'))).toEqual(['FITS']);
  });

  it('are all of them, when the database holds no such figure yet', async () => {
    const result = await screen(await database(stocks), 'Return 5Y > 100');
    expect(result).toMatchObject({ rows: [], matched: 0, tested: 0, stocks: 6, excluded: { stale: 2, missing: { 'Return 5Y': 4 } } });
    expect(result.warnings.at(-1)).toBe('No stock could be tested, so this is not a result of the query. "excluded" has the reasons');
  });

  it('are named when a formula has no result for them', async () => {
    const result = await screen(await database({ FLAT: { figures: { dma50: 100, dma200: 100 } }, UP: { figures: { dma50: 110, dma200: 100 } } }), 'Close / (DMA 50 - DMA 200) < 1000');
    expect(symbols(result)).toEqual(['UP']);
    expect(result).toMatchObject({ tested: 1, excluded: { missing: {}, noResult: 1, details: [{ reason: 'A formula in the query has no result for it, such as a division by zero', symbols: ['FLAT'] }] } });
  });

  it('can be a stock without an industry', async () => {
    const db = await database(stocks);
    await db.stock.update({ where: { symbol: 'FITS' }, data: { industry: null } });
    const result = await screen(db, 'Sector != FMCG', { sort: { field: 'Symbol', direction: 'asc' }, columns: ['Sector'] });
    expect(symbols(result)).toEqual(['DEMERGED', 'FALLS', 'YOUNG']);
    expect(result.excluded.missing).toEqual({ Sector: 1 });
  });
});

describe('the order and the page', () => {
  const stocks: Record<string, TestStock> = {
    'M&M': { figures: { ret1y: 5, pctFrom52wHigh: -3 }, industry: 'Power' },
    AAA: { figures: { ret1y: null, pctFrom52wHigh: -1 } },
    BBB: { figures: { ret1y: 20, pctFrom52wHigh: null } },
    CCC: { figures: { ret1y: 5, pctFrom52wHigh: -2 } },
    DDD: { figures: { ret1y: -7, pctFrom52wHigh: -2 } },
  };
  it.each([
    [undefined, ['AAA', 'CCC', 'DDD', 'M&M', 'BBB']],
    [{ field: 'Return 1Y', direction: 'desc' }, ['BBB', 'CCC', 'M&M', 'DDD', 'AAA']],
    [{ field: 'Return 1Y', direction: 'asc' }, ['DDD', 'CCC', 'M&M', 'BBB', 'AAA']],
    [{ field: 'Symbol', direction: 'desc' }, ['M&M', 'DDD', 'CCC', 'BBB', 'AAA']],
    [{ field: 'Sector', direction: 'desc' }, ['M&M', 'AAA', 'BBB', 'CCC', 'DDD']],
  ] as const)('by %j: blank values last, equal ones by symbol', async (sort, expected) => {
    expect(symbols(await screen(await database(stocks), 'Close > 0', sort && { sort }))).toEqual(expected);
  });

  it('gives one page, and counts all matches', async () => {
    const db = await database(stocks);
    const page = await screen(db, 'Close > 0', { limit: 2, offset: 1 });
    expect([symbols(page), page.matched, page.tested]).toEqual([['CCC', 'DDD'], 5, 5]);
    expect(await screen(db, 'Close > 0', { offset: 10 })).toMatchObject({ rows: [], matched: 5 });
  });

  it('sorts names as people do', async () => {
    const db = await database({ ONE: { figures: {} }, TWO: { figures: {} } });
    await db.stock.update({ where: { symbol: 'ONE' }, data: { name: 'eClerx Services Ltd.' } });
    await db.stock.update({ where: { symbol: 'TWO' }, data: { name: 'Zydus Ltd.' } });
    expect(symbols(await screen(db, 'Close > 0', { sort: { field: 'Company Name', direction: 'asc' } }))).toEqual(['ONE', 'TWO']);
  });
});

describe('notes and warnings', () => {
  it('say what limits a 52-week figure, and only then', async () => {
    const db = await database({ YOUNG: { figures: { pctFrom52wHigh: -1, historyFrom: '2026-10-01' } }, GAPS: { figures: { pctFrom52wHigh: -2 }, hasGap: true } });
    await db.$transaction(recordIssues(db, [{ kind: 'live feed disagrees', subject: 'GAPS', date: TODAY, detail: 'It gives a high of 120' }]));
    const notes = async (query: string, sort = { field: 'Symbol', direction: 'desc' as const }) => (await screen(db, query, { sort })).rows.map((row) => row.notes);
    expect(await notes('% from 52w High > -5')).toEqual([
      ['First price on 2026-10-01, so the 52-week range covers less than a year'],
      ["1 day of the past year missing from NSE's history. A high or low on them would be unknown", `NSE's live feed disagreed on ${TODAY}. It gives a high of 120`],
    ]);
    expect(await notes('Close > 5')).toEqual([[], []]);
    expect((await notes('Close > 5', { field: '% from 52w High', direction: 'desc' })).map((list) => list.length)).toEqual([1, 2]);
  });

  it('say why a column is blank', async () => {
    const db = await database({ DEMERGED: { figures: { unadjustedFields: 'ret_1y,dma_200', unadjustedReason: 'Demerger on 2026-04-30' } } });
    const { rows } = await screen(db, 'Close > 5', { columns: ['Return 1Y', 'Return 1M'] });
    expect(rows[0]).toMatchObject({ values: { 'Return 1Y': null, 'Return 1M': null }, notes: ['UNADJUSTED: Demerger on 2026-04-30, so there is no Return 1Y'] });
  });

  it.each([
    ['2026-12-25T17:00:00+05:30', 0], // Friday's prices are not out yet.
    ['2026-12-25T19:00:00+05:30', 1],
    ['2026-12-27T12:00:00+05:30', 1],
    ['2026-12-29T19:00:00+05:30', 3],
  ])('at %s count %i newer days that could be fetched', async (time, days) => {
    const { warnings } = await screen(await database({ ONE: { figures: {} } }), 'Close > 5', { now: Date.parse(time) });
    expect(warnings).toEqual(days === 0 ? [] : [`The newest prices are from ${TODAY}. Unless NSE was closed since, ${days} newer day${days === 1 ? '' : 's'} can be fetched: npm run sync -- daily`]);
  });
});

describe('a database that is not ready', () => {
  it('is an error with the command that helps, and not an empty result', async () => {
    const db = await testDatabase();
    const query = await parse(db, 'Close > 5');
    await expect(screen(db, query)).rejects.toThrow('The database holds no prices yet. Load them with: npm run sync -- backfill');
    await addTradingDays(db, TODAY);
    await expect(screen(db, query)).rejects.toThrow('The member list of Nifty 500 is not loaded. See: npm run constituents -- status');
    await expect(screen(db, query, { universe: 'all' })).rejects.toThrow('No index list is loaded. Load them with: npm run constituents -- import');
  });
});

it('reads one state of the database, although a sync stores a new day meanwhile', async () => {
  const db = await database({ ONE: { figures: { pctFrom52wHigh: -1 } } });
  const [{ file }] = await db.$queryRaw<[{ file: string }]>`SELECT file FROM pragma_database_list WHERE name = 'main'`;
  const writer = await openDatabase(`file:${file}`);
  onTestFinished(() => writer.$disconnect());

  // The new day arrives right after the screen has looked up which day is the newest.
  const interrupted = <T extends object>(queries: T): T => new Proxy(queries, {
    get(target, property) {
      const value = Reflect.get(target, property) as any;
      if (property === '$transaction') return (body: (tx: object) => unknown, options: object) => value.call(target, (tx: object) => body(interrupted(tx)), options);
      if (property !== 'indexBar') return typeof value === 'function' ? value.bind(target) : value;
      return { findMany: async (args: object) => {
        const found = await value.findMany(args);
        await addTradingDays(writer, '2026-12-28');
        await writer.indicator.updateMany({ data: { date: '2026-12-28' } });
        return found;
      } };
    },
  });
  const query = await parse(db, 'Close > 5');
  const result = await screen(interrupted(db), query);
  expect(result.day).toBe(TODAY);
  expect(result.rows.map(({ symbol, asOf, stale }) => ({ symbol, asOf, stale }))).toEqual([{ symbol: 'ONE', asOf: TODAY, stale: false }]);
  expect((await screen(db, query)).day).toBe('2026-12-28'); // The next one sees it.
});

describe('the SQL', () => {
  const HOSTILE = `x'); DROP TABLE symbols; --`;
  const replaced = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(replaced);
    if (typeof node !== 'object' || node === null) return node;
    const { type, value } = node as Value & { value: unknown };
    if (type === 'number') return num(-987.125);
    if (type === 'text') return text(`${HOSTILE}${String(value).length}`);
    return Object.fromEntries(Object.entries(node).map(([key, part]) => [key, replaced(part)]));
  };

  it('does not change with the numbers and texts of a query, which are all bound', () => {
    const next = randomQueries(randomNumbers(3), Object.keys(PROPERTIES));
    for (let i = 0; i < 500; i++) {
      const ast = next();
      if (JSON.stringify(ast).includes('"Sector"')) continue; // Its values decide which table is read. See the next test.
      const [original, hostile] = [compile(ast), compile(replaced(ast) as Condition)];
      expect(hostile.sql).toBe(original.sql);
      expect(hostile.sql).not.toContain('DROP');
      expect(hostile.values).toHaveLength(original.values.length);
      expect(hostile.values.every((value) => value === -987.125 || String(value).startsWith(HOSTILE))).toBe(true);
    }
  });

  it('binds a sector too', () => {
    const { sql, values } = compile(isIn(field('Sector'), text('Pharma'), text(HOSTILE)));
    expect(sql).not.toContain('DROP');
    expect(values).toEqual([HOSTILE, 'Nifty Pharma']);
  });

  it('leaves the tables alone when a tree with a hostile text is run', async () => {
    const db = await database({ ONE: { figures: {} } });
    for (const name of ['Symbol', 'Company Name', 'Sector', 'Industry']) {
      const { ast: _, ...rest } = await parse(db, `${name === 'Symbol' ? 'Symbol = ONE' : name === 'Company Name' ? 'Name = ONE Ltd.' : `${name} = Healthcare`}`);
      expect((await screen(db, { ...rest, ast: { version: 1, ...compare(field(name), '=', text(HOSTILE)) } })).matched).toBe(0);
    }
    expect(await db.stock.count()).toBe(1);
  });

  it('has no place for a field that is not in the list', async () => {
    const db = await database({ ONE: { figures: {} } });
    const query = await parse(db, 'Close > 5');
    for (const name of ['close; DROP TABLE symbols', 'i.close', 'Turnover', 'constructor', '']) {
      expect(() => compile(compare(field(name), '>', num(1)))).toThrow(`There is no column for the field ${name}`);
      await expect(screen(db, query, { sort: { field: name, direction: 'desc' } })).rejects.toThrow('There is no column');
      await expect(screen(db, query, { columns: [name] })).rejects.toThrow('There is no column');
    }
  });
});

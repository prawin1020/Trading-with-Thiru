import { describe, expect, it } from 'vitest';
import { createApi } from '../src/api/index.ts';
import type { Db } from '../src/db/client.ts';
import { FIELDS } from '../src/query/fields.ts';
import { partsOf, readFormulas } from '../src/query/formulas.ts';
import { fieldsNow } from '../src/screen/fundamentals.ts';
import { call } from './call-api.ts';
import { exportOf, importText, SYNTHETIC_LINE } from './fundamentals-fixture.ts';
import { addStocks, addTradingDays, NOW, TODAY, YESTERDAY, type TestStock } from './screen-fixture.ts';
import { testDatabase } from './test-database.ts';

const stock = (pctFrom52wHigh: number, more: TestStock = {}): TestStock => ({ ...more, figures: { close: 100, dma200: 90, pctFrom52wHigh, ...more.figures } });
/** Nearest to its high first, so the results come in the order of this list. */
const STOCKS: Record<string, TestStock> = { AAA: stock(-1), BBB: stock(-2), CCC: stock(-3), DDD: stock(-4), YOUNG: stock(-5, { figures: { dma200: null } }), NOROW: stock(-6), BEHIND: stock(-7, { date: YESTERDAY }) };

async function market(file?: string, options?: Parameters<typeof importText>[2]) {
  const db = await testDatabase();
  await addTradingDays(db, YESTERDAY, TODAY);
  await addStocks(db, STOCKS);
  // In the Pharma index, but not in the Nifty 500.
  await db.stock.create({ data: { symbol: 'OUTSIDE', name: 'Outside Ltd.', industry: 'Healthcare', isin: 'INEOUTSIDE' } });
  const index = await db.marketIndex.create({ data: { name: 'Nifty Pharma', constituentsAsOf: TODAY } });
  await db.constituentMembership.createMany({ data: ['OUTSIDE', 'AAA'].map((symbol) => ({ indexId: index.id, symbol, validFrom: TODAY })) });
  if (file) await importText(db, file, options);
  return { db, api: createApi(async () => db, () => NOW) };
}
type Api = Awaited<ReturnType<typeof market>>['api'];

const FILE = exportOf([
  { 'NSE Code': 'AAA', 'P/E': 10, 'Industry PE': 20, ROCE: 30, Debt: 50, 'Mar Cap': 1_000, 'Credit rating': 'AAA', 'Div Yld': 415.9 },
  { 'NSE Code': 'BBB', 'P/E': 20, 'Industry PE': 20, ROCE: 20, Debt: 1, 'Mar Cap': 3, 'Credit rating': 'AA+', 'Div Yld': 1 },
  { 'NSE Code': 'CCC', 'P/E': 25, 'Industry PE': 24.9, Debt: '', 'Mar Cap': 100, 'Credit rating': 'A', 'Div Yld': 2 },
  { 'NSE Code': 'DDD', 'P/E': '', 'Industry PE': 24.9, ROCE: 5, Debt: 5, 'Mar Cap': 0, 'Div Yld': 3 },
  { 'NSE Code': 'YOUNG', 'P/E': 5, 'Industry PE': 6, ROCE: 40, Debt: 5, 'Mar Cap': 10, 'Div Yld': 3 },
]);

const run = async (api: Api, query: string, more: object = {}) => (await call(api.runScreen, { body: { query, ...more } })).json;
const found = async (api: Api, query: string, more?: object): Promise<string[]> => (await run(api, query, more)).rows.map((row: { symbol: string }) => row.symbol);
const field = async (api: Api, name: string) => (await call(api.listFields)).json.fields.find((one: { name: string }) => one.name === name);

describe('a query on fundamentals', () => {
  it('compares a field with a number, with another field and with a calculation', async () => {
    const { api } = await market(FILE);
    expect(await found(api, 'ROCE > 15')).toEqual(['AAA', 'BBB', 'YOUNG']);
    expect(await found(api, 'Price to Earning < Industry PE')).toEqual(['AAA', 'YOUNG']);
    expect(await found(api, 'PE < Industry PE AND ROCE > 15')).toEqual(['AAA', 'YOUNG']);
    expect(await found(api, 'Price to Earning >= Industry PE')).toEqual(['BBB', 'CCC']);
    expect(await found(api, 'PE < 0.6 * Industry P/E')).toEqual(['AAA']);
    expect((await run(api, 'PE < Industry PE')).query_canonical).toBe('Price to Earning < Industry PE');
  });

  it('can be combined with prices', async () => {
    const { api } = await market(FILE);
    expect(await found(api, 'ROCE > 15 AND Close > DMA 200')).toEqual(['AAA', 'BBB']);
    expect(await found(api, 'ROCE > 25 OR Close > DMA 200')).toEqual(['AAA', 'BBB', 'CCC', 'DDD', 'YOUNG', 'NOROW']);
    expect(await found(api, 'ROCE > 0', { sort: { field: 'ROCE', direction: 'asc' } })).toEqual(['DDD', 'BBB', 'AAA', 'YOUNG']);
  });

  it('works out Debt to Market Cap, which is blank if one part is blank or the market cap is 0', async () => {
    const { api } = await market(FILE);
    const { rows, excluded } = await run(api, 'Debt to Market Cap > 0', { columns: ['Debt to Market Cap', 'Debt'] });
    expect(rows.map(({ symbol, values }: any) => [symbol, values['Debt to Market Cap']])).toEqual([['AAA', 0.05], ['BBB', 0.3333], ['YOUNG', 0.5]]); // 1 / 3, and not 0 as with whole numbers.
    expect(excluded.missing_data).toEqual({ 'Debt to Market Cap': 3 });
    expect(excluded.missing_data_reasons).toEqual({ 'Debt to Market Cap': { 'field blank in export': 1, 'its formula divides by zero': 1, 'no row in the export': 1 } });
    expect(await found(api, 'Debt / Market Capitalization < 0.1')).toEqual(await found(api, 'Debt to Market Cap < 0.1'));
    expect(await found(api, 'Earnings Yield > 6')).toEqual(['AAA', 'YOUNG']);
  });

  it('says why a stock could not be tested: outside the export, no line in it, or a blank cell', async () => {
    const { api } = await market(FILE);
    const { total_tested, excluded } = await run(api, 'ROCE > 15 AND DMA 200 > 0', { universe: 'all' });
    expect(total_tested).toBe(3);
    expect(excluded).toEqual({
      stale: 2,
      missing_data: { ROCE: 2, 'DMA 200': 1 },
      missing_data_reasons: { ROCE: { 'field blank in export': 1, 'no row in the export': 1 }, 'DMA 200': { 'the stock or the database has too little history for it': 1 } },
      no_result: 0,
      details: expect.arrayContaining([
        { reason: 'No ROCE: field blank in export', stale: false, as_of_date: TODAY, symbols: ['CCC'] },
        { reason: 'No ROCE: no row in the export', stale: false, as_of_date: TODAY, symbols: ['NOROW'] },
      ]),
    });
    const all = await run(api, 'ROCE > 15', { universe: 'all', include_stale: true });
    expect(all.excluded.missing_data_reasons.ROCE).toEqual({ 'field blank in export': 1, 'no row in the export': 2, 'not in Nifty 500 export': 1 });
    expect(all.excluded.details).toContainEqual({ reason: 'No ROCE: not in Nifty 500 export', stale: true, as_of_date: null, symbols: ['OUTSIDE'] });
    expect(all.excluded.missing_data.ROCE).toBe(4);
  });

  it('never takes a blank for a value, not even with NOT', async () => {
    const { api } = await market(FILE);
    for (const query of ['NOT ROCE > 100', 'ROCE != 5', 'ROCE NOT BETWEEN 1 AND 2']) expect(await found(api, query), query).not.toContain('CCC');
    expect(await found(api, 'Credit rating != AAA')).toEqual(['BBB', 'CCC']);
  });

  it('compares a credit rating as a text, with = and IN only', async () => {
    const { api } = await market(FILE);
    expect(await found(api, 'Credit rating = AAA')).toEqual(['AAA']);
    expect(await found(api, 'Credit rating = AA+ AND Close > 5')).toEqual(['BBB']);
    expect(await found(api, 'credit rating IN (aaa, "AA+")')).toEqual(['AAA', 'BBB']);
    expect(await field(api, 'Credit rating')).toMatchObject({ type: 'text', values: ['A', 'AA+', 'AAA'] });
    for (const operator of ['>', '<', '>=', '<=', 'BETWEEN']) {
      expect(await call(api.runScreen, { body: { query: `Credit rating ${operator} 5` } }), operator).toMatchObject({ status: 400, json: { errors: [{ code: 'TYPE_MISMATCH', position: 14, message: `Credit rating is text, so ${operator} does not work with it.`, expected: '=, !=, IN or NOT IN', suggestion: 'Write Credit rating = A' }] } });
    }
    expect((await run(api, 'Credit rating = BB')).errors).toMatchObject([{ code: 'UNKNOWN_VALUE', suggestion: 'Known are A, AA+, AAA' }]);
  });

  it('notes on a row what the import found suspicious about its figures, and warns that there is one', async () => {
    const { api } = await market(FILE);
    const { rows, warnings } = await run(api, 'Dividend yield > 1');
    expect(rows[0]).toMatchObject({ symbol: 'AAA', notes: ['CHECK: Dividend yield is 415.9, and above 20 is hardly possible'] });
    expect(rows[1].notes).toEqual([]);
    expect(warnings).toContain('1 row of 4 with a figure that looks wrong. The notes say which');
    // Not where that figure plays no part.
    const { rows: others, warnings: none } = await run(api, 'ROCE > 25');
    expect(others[0].notes).toEqual([]);
    expect(none.join()).not.toContain('looks wrong');
  });
});

describe('which export counts', () => {
  const line = (values: Record<string, string | number>) => exportOf([{ 'NSE Code': 'AAA', ...values }]);

  it('is the newest alone. Its gaps are not filled from an older one', async () => {
    const { db, api } = await market(exportOf([{ 'NSE Code': 'AAA', ROCE: 1, Debt: 5 }, { 'NSE Code': 'BBB', ROCE: 2, Debt: 5 }]), { asOf: '2026-11-30' });
    expect(await found(api, 'ROCE > 0')).toEqual(['AAA', 'BBB']);
    await importText(db, line({ ROCE: 3 }));
    expect((await run(api, 'ROCE > 0', { columns: ['ROCE'] })).rows).toMatchObject([{ symbol: 'AAA', values: { ROCE: 3 } }]);
    expect((await run(api, 'Debt > 0')).errors[0].message).toBe('FIELD_NOT_AVAILABLE: Debt (not a column of the export of 2026-12-24)');
  });

  it('is the one of the newest day, even if an older one was imported last. Its date and its figures belong together', async () => {
    const { db, api } = await market(line({ ROCE: 3, 'Credit rating': 'AAA' }));
    await importText(db, line({ ROCE: 1, 'Credit rating': 'B' }), { asOf: '2026-11-30' });
    const { rows, fundamentals } = await run(api, 'ROCE > 0', { columns: ['ROCE', 'Credit rating'] });
    expect([fundamentals.as_of, rows[0].values]).toEqual([TODAY, { ROCE: 3, 'Credit rating': 'AAA' }]);
    expect((await field(api, 'Credit rating')).values).toEqual(['AAA']);
  });

  it('is told with its own date in every answer about the market', async () => {
    const { api } = await market(FILE, { asOf: YESTERDAY });
    const fundamentals = { as_of: YESTERDAY, source: 'Screener.in CSV export', badge: 'SNAPSHOT', synthetic: false, scope: 'Nifty 500', stocks: 5, imported_at: new Date(NOW).toISOString() };
    const answers = [await call(api.runScreen, { body: { query: 'Close > 5' } }), await call(api.listUniverses), await call(api.listSectorLeaders), await call(api.getHistory, { symbol: 'AAA' })];
    for (const { json } of answers) expect(json).toMatchObject({ data_as_of: TODAY, fundamentals });
    expect((await run(api, 'ROCE > 1')).warnings.join()).not.toContain('SYNTHETIC');
  });

  it('carries the badge SYNTHETIC FIXTURE as long as made-up figures are the newest', async () => {
    const { db, api } = await market(FILE, { asOf: YESTERDAY });
    await importText(db, `${SYNTHETIC_LINE}\n${line({ ROCE: 22.22 })}`);
    const made = await run(api, 'ROCE > 1');
    expect(made.fundamentals).toMatchObject({ badge: 'SYNTHETIC FIXTURE', synthetic: true, as_of: TODAY });
    expect(made.warnings[0]).toBe('SYNTHETIC FIXTURE: the fundamentals are made up. Do not use them for decisions');
    expect((await run(api, 'Close > 5')).fundamentals.badge).toBe('SYNTHETIC FIXTURE'); // Also where they play no part.
    expect((await run(api, 'Close > 5', { columns: ['ROCE'] })).warnings[0]).toContain('SYNTHETIC FIXTURE');
    await importText(db, line({ ROCE: 5 }));
    expect((await run(api, 'ROCE > 1')).fundamentals).toMatchObject({ badge: 'SNAPSHOT', synthetic: false });
  });

  it('is told to be old once companies have reported another quarter', async () => {
    const { api } = await market(FILE, { asOf: '2026-09-23' });
    expect((await run(api, 'ROCE > 1')).warnings).toContain('The fundamentals are from 2026-09-23, more than three months before the prices. Companies have reported a quarter since');
    expect((await run(api, 'Close > 5')).warnings).toEqual(['1 stock of 7 left out as STALE. Include stale stocks to see them, each with its own date']);
    expect((await run((await market(FILE, { asOf: '2026-09-24' })).api, 'ROCE > 1')).warnings.join()).not.toContain('three months');
  });
});

describe('a field without data', () => {
  const refusal = async (api: Api, query: string) => (await run(api, query)).errors?.map(({ message }: { message: string }) => message);

  it('is refused with the reason that is true at the moment', async () => {
    const { db, api } = await market();
    expect(await refusal(api, 'ROCE > 5 AND ROE > 5 AND Debt to Market Cap < 1 AND Turnover > 5')).toEqual([
      'FIELD_NOT_AVAILABLE: ROCE (no fundamentals imported yet)', 'FIELD_NOT_AVAILABLE: ROE (not offered in Screener export columns)', 'FIELD_NOT_AVAILABLE: Debt to Market Cap (needs Debt: no fundamentals imported yet)',
      "FIELD_NOT_AVAILABLE: Turnover (not stored, because NSE's nightly bulk quote leaves it out)",
    ]);
    await importText(db, exportOf([{ 'NSE Code': 'AAA', ROCE: 5, Debt: 5, 'Current ratio': '' }]));
    expect(await refusal(api, 'ROCE > 1')).toBeUndefined();
    expect(await refusal(api, 'Industry PE > 1')).toEqual(['FIELD_NOT_AVAILABLE: Industry PE (not a column of the export of 2026-12-24)']);
    expect(await refusal(api, 'Current ratio > 1')).toEqual(['FIELD_NOT_AVAILABLE: Current ratio (blank for every stock in the export of 2026-12-24)']);
    expect(await refusal(api, 'Debt to Market Cap < 1')).toEqual(['FIELD_NOT_AVAILABLE: Debt to Market Cap (needs Market Capitalization: not a column of the export of 2026-12-24)']);
  });

  it('is one of those that Screener does not offer, until an export has it all the same', async () => {
    const { db, api } = await market(FILE);
    const names = ['Debt to equity', 'ROE', 'Pledged percentage', 'DII holding', 'Sales growth 3Years', 'Sales growth 5Years', 'Profit growth 3Years', 'Profit growth 5Years', 'Price to book value', 'Book value'];
    for (const name of names) expect(await refusal(api, `${name} > 1`)).toEqual([`FIELD_NOT_AVAILABLE: ${name} (not offered in Screener export columns)`]);
    expect(await field(api, 'ROE')).toMatchObject({ available_now: false, unavailable_because: 'Not offered in Screener export columns' });
    await importText(db, exportOf([{ 'NSE Code': 'BBB', 'Debt / Eq': 0.4, 'Return on equity': 21 }]));
    expect(await found(api, 'Debt to equity < 0.5 AND ROE > 20')).toEqual(['BBB']);
    expect(await field(api, 'ROE')).toMatchObject({ available_now: true });
    expect(await field(api, 'ROE')).not.toHaveProperty('unavailable_because');
  });

  it('does not keep a rating from being typed before there are any', async () => {
    const { api } = await market();
    for (const [query, canonical] of [['Credit rating = AA+', 'Credit rating = "AA+"'], ['Credit rating IN (AAA, CRISIL AA+/Stable)', 'Credit rating IN (AAA, "CRISIL AA+/Stable")'], ['Credit rating = "A, B"', 'Credit rating = "A, B"']]) {
      const { json } = await call(api.validateQuery, { body: { query } });
      expect(json).toMatchObject({ valid: true, runnable: false, query_canonical: canonical, errors: [{ code: 'FIELD_NOT_AVAILABLE' }] });
      expect((await call(api.validateQuery, { body: { query: canonical } })).json.ast).toEqual(json.ast);
    }
    expect((await call(api.validateQuery, { body: { query: 'Credit rating > 5' } })).json).toMatchObject({ valid: false, errors: [{ code: 'TYPE_MISMATCH', suggestion: 'Write Credit rating = AAA' }] });
  });

  it('that is not verified can be used, with a warning', async () => {
    const { api } = await market(exportOf([{ 'NSE Code': 'AAA', Leverage: 2, 'Financial leverage': 3, Dilholding: 4 }]));
    expect((await run(api, 'Leverage > 1 AND Financial leverage > 1')).warnings).toContain('What Screener means by Leverage and Financial leverage is not verified');
    expect(await field(api, 'Leverage')).toMatchObject({ available_now: true, label: 'not verified' });
  });
});

describe('formulas', () => {
  const some = (formula: string) => readFormulas([...FIELDS, { ...FIELDS.find(({ name }) => name === 'ROCE')!, name: 'Mine', aliases: [], formula }]);

  it('are read from docs/FIELDS.md, so a ratio of your own is one more line there', () => {
    expect(some('Free cash flow / Market Cap * 100').get('Mine')).toMatchObject({ type: 'arithmetic', operator: '*' });
    expect(partsOf('Debt to Market Cap')).toEqual(['Debt', 'Market Capitalization']);
    expect(partsOf('% from DMA 200')).toEqual(['Close', 'DMA 200']);
    expect(partsOf('ROCE')).toEqual(['ROCE']);
  });

  it.each([['Debt / Nothing', 'Unknown field "Nothing"'], ['Debt > 5', 'A comparison has two sides'], ['Debt > 5 AND Debt', 'is not a formula of stored fields'], ['Sector', 'Sector is text'], ['2 * Debt to Market Cap', 'Unknown field'], ['5', 'compares only numbers']])('stop the program if they make no sense: %s', (formula, message) => {
    expect(() => some(formula)).toThrow(/^docs\/FIELDS\.md, Mine: /);
    expect(() => some(formula)).toThrow(message);
  });

  it('have data as soon as all their parts have', () => {
    const now = (counts: [string, number][]) => fieldsNow({ asOf: TODAY, columns: new Set(['Debt', 'Market Capitalization']), counts: new Map(counts) }).find(({ name }) => name === 'Debt to Market Cap')!.missing;
    expect(now([['Debt', 5], ['Market Capitalization', 5]])).toBeNull();
    expect(now([['Debt', 5]])).toMatchObject({ reason: 'needs Market Capitalization: blank for every stock in the export of 2026-12-24' });
  });
});

it('a user can keep a screen on fundamentals that cannot run yet, and it runs after the import', async () => {
  const { db, api }: { db: Db; api: Api } = await market();
  const { json: saved } = await call(api.createScreen, { body: { name: 'Mine', query: 'ROCE > 15 AND Credit rating = AAA' } });
  expect(saved).toMatchObject({ runnable: false, fields_without_data: ['ROCE', 'Credit rating'] });
  await importText(db, FILE);
  expect((await call(api.getScreen, { id: saved.id })).json).toMatchObject({ runnable: true, fields_without_data: [] });
  expect(await found(api, saved.query)).toEqual(['AAA']);
});

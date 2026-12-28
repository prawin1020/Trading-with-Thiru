import dns from 'node:dns/promises';
import http from 'node:http';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createApi } from '../src/api/index.ts';
import { NotReadyError, type Db } from '../src/db/client.ts';
import { DISCLAIMER } from '../src/labels.ts';
import { FIELDS } from '../src/query/fields.ts';
import { saveIndexBars } from '../src/sync/store.ts';
import { blockNetwork } from './block-network.ts';
import { call, type Api, type Call } from './call-api.ts';
import { indexBars, weekdays } from './fake-provider.ts';
import { addStocks, addTradingDays, NOW, TODAY, YESTERDAY, type TestStock } from './screen-fixture.ts';
import { testDatabase } from './test-database.ts';

async function apiWith(stocks: Record<string, TestStock>): Promise<Api & { db: Db }> {
  const db = await testDatabase();
  await addTradingDays(db, YESTERDAY, TODAY);
  await addStocks(db, stocks);
  return { ...createApi(async () => db, () => NOW), db };
}

const STOCKS: Record<string, TestStock> = {
  LAURUSLABS: { figures: { close: 110, dma200: 90.123456, rsi14: 60, pctFrom52wHigh: -0.5219527 }, industry: 'Healthcare', indices: ['Nifty Healthcare Index', 'Nifty Pharma'] },
  SBIN: { figures: { close: 100, dma200: 90, rsi14: 55, pctFrom52wHigh: -2 }, industry: 'Financial Services', indices: ['Nifty Financial Services', 'Nifty Bank'] },
  YOUNG: { figures: { close: 100, rsi14: 60, pctFrom52wHigh: 0 }, industry: 'Power' },
  BEHIND: { figures: { close: 100, dma200: 90, rsi14: 60, pctFrom52wHigh: -1 }, date: YESTERDAY, industry: 'Healthcare', indices: ['Nifty Healthcare Index'] },
};
const TREND = 'Price > DMA 200 AND RSI between 50 and 70';

const LABELS = {
  data_as_of: TODAY,
  fundamentals: null,
  sources: [{ provider: 'test', badge: 'EOD', as_of_date: TODAY, first_fetched_at: '2026-12-24T13:30:00.000Z', last_fetched_at: '2026-12-24T13:30:00.000Z' }],
  survivorship_bias: { members_known_since: TODAY, note: expect.stringMatching(/^Index members are known only from 2026-12-24 on\..*\(survivorship bias\)\.$/) },
  disclaimer: DISCLAIMER.replace('\n', ' '),
};

it('would notice a handler that uses the network', async () => {
  const attempts: string[] = [];
  onTestFinished(blockNetwork((attempt) => attempts.push(attempt)));
  await expect(fetch('https://mcp.nseindia.in/')).rejects.toThrow();
  await expect(fetch('http://127.0.0.1:4321/')).rejects.toThrow();
  expect(() => http.get('http://127.0.0.1:4321/')).toThrow('The test allows no network: connect');
  await expect(async () => dns.lookup('mcp.nseindia.in')).rejects.toThrow('The test allows no network: lookup');
  expect(attempts).toHaveLength(4);
});

describe('POST /api/screen', () => {
  it('answers with the stocks, the count of the others, and where the numbers come from', async () => {
    const api = await apiWith(STOCKS);
    const { status, json, headers } = await call(api.runScreen, { body: { query: TREND } });
    expect(status).toBe(200);
    expect(headers.get('cache-control')).toBe('no-store');
    expect(json).toEqual({
      rows: [
        { symbol: 'LAURUSLABS', company: 'LAURUSLABS Ltd.', sector: 'Healthcare', as_of_date: TODAY, stale: false, values: { Close: 110, 'DMA 200': 90.1235, 'RSI 14': 60, '% from 52w High': -0.522 }, notes: [] },
        { symbol: 'SBIN', company: 'SBIN Ltd.', sector: 'Financials', as_of_date: TODAY, stale: false, values: { Close: 100, 'DMA 200': 90, 'RSI 14': 55, '% from 52w High': -2 }, notes: [] },
      ],
      total_matched: 2,
      total_tested: 2,
      excluded: {
        stale: 1,
        missing_data: { 'DMA 200': 1 },
        missing_data_reasons: { 'DMA 200': { 'the stock or the database has too little history for it': 1 } },
        no_result: 0,
        details: [
          { reason: 'STALE: prices complete only up to 2026-12-23', stale: true, as_of_date: YESTERDAY, symbols: ['BEHIND'] },
          { reason: 'No DMA 200: the stock or the database has too little history for it', stale: false, as_of_date: TODAY, symbols: ['YOUNG'] },
        ],
      },
      query_canonical: 'Close > DMA 200 AND RSI 14 BETWEEN 50 AND 70',
      ast: {
        version: 1,
        type: 'and',
        children: [
          { type: 'compare', operator: '>', left: { type: 'field', name: 'Close' }, right: { type: 'field', name: 'DMA 200' } },
          { type: 'between', value: { type: 'field', name: 'RSI 14' }, low: { type: 'number', value: 50 }, high: { type: 'number', value: 70 } },
        ],
      },
      universe: { id: 'nifty500', name: 'Nifty 500', stocks: 4 },
      columns: ['Close', 'DMA 200', 'RSI 14', '% from 52w High'],
      sort: { field: '% from 52w High', direction: 'desc' },
      limit: 50,
      offset: 0,
      include_stale: false,
      warnings: ['1 stock of 4 left out as STALE. Include stale stocks to see them, each with its own date'],
      ...LABELS,
      took_ms: expect.any(Number),
    });
  });

  it('takes the universe, columns, order and page from the request', async () => {
    const api = await apiWith(STOCKS);
    const { json } = await call(api.runScreen, { body: { query: 'Price > 5', universe: 'sector:Healthcare', columns: ['rsi', 'Index'], sort: { field: 'symbol', direction: 'asc' }, limit: 1, offset: 0, include_stale: true } });
    expect(json).toMatchObject({ universe: { id: 'sector:Healthcare', name: 'Nifty Healthcare Index', stocks: 2 }, columns: ['RSI 14', 'Index'], sort: { field: 'Symbol', direction: 'asc' }, limit: 1, include_stale: true, total_matched: 2 });
    expect(json.rows).toMatchObject([{ symbol: 'BEHIND', as_of_date: YESTERDAY, stale: true, values: { 'RSI 14': 60, Index: ['Nifty 500', 'Nifty Healthcare Index'] }, notes: ['STALE: prices complete only up to 2026-12-23'] }]);
    expect(json.warnings).toEqual(['1 row of 2 STALE. Their figures are from older days, so this order compares prices of different days']);
  });

  it.each([
    ['?include_stale=true', undefined, true],
    ['?include_stale=true', false, true],
    ['?include_stale=false', true, false],
    ['', true, true],
    ['', null, false],
  ])('with the address %j and %j in the body, shows stale stocks: %s', async (search, include_stale, shown) => {
    const { json } = await call((await apiWith(STOCKS)).runScreen, { search, body: { query: TREND, include_stale } });
    expect(json.rows.map((row: { symbol: string }) => row.symbol).includes('BEHIND')).toBe(shown);
    expect(json).toMatchObject({ include_stale: shown, excluded: { stale: shown ? 0 : 1 } });
  });

  it('gives 50 rows unless asked for more, and never more than 500', async () => {
    const api = await apiWith(Object.fromEntries(Array.from({ length: 510 }, (_, i) => [`S${String(i).padStart(3, '0')}`, { figures: { pctFrom52wHigh: -i / 10 } }])));
    const page = async (parts: object) => (await call(api.runScreen, { body: { query: 'Close > 5', ...parts } })).json;
    expect(await page({})).toMatchObject({ rows: { length: 50, 0: { symbol: 'S000' } }, total_matched: 510, limit: 50 });
    expect((await page({ limit: 500 })).rows).toHaveLength(500);
    expect((await page({ limit: 500, offset: 500 })).rows).toMatchObject([{ symbol: 'S500' }, ...Array(8).fill({}), { symbol: 'S509' }]);
    expect(await page({ limit: 501 })).toEqual({ errors: [{ code: 'INVALID_REQUEST', in: 'limit', message: 'At most 500. Use offset for the rows after them' }] });
  });

  it('counts the stocks that a 5-year return leaves out, and says that this is no result', async () => {
    const { status, json } = await call((await apiWith(STOCKS)).runScreen, { body: { query: 'Return 5Y > 100' } });
    expect(status).toBe(200);
    expect(json).toMatchObject({ rows: [], total_matched: 0, total_tested: 0, excluded: { stale: 1, missing_data: { 'Return 5Y': 3 } } });
    expect(json.warnings.at(-1)).toMatch(/^No stock could be tested, so this is not a result of the query/);
  });

  it.each([
    [{ query: 'ROCE > 22' }, 'query', 'ROCE'],
    [{ query: 'Close > 5 AND (ROCE > 22 OR RSI > 5)' }, 'query', 'ROCE'],
    [{ query: 'Close > 5', columns: ['Close', 'PE'] }, 'columns[1]', 'Price to Earning'],
    [{ query: 'Close > 5', sort: { field: 'Mcap' } }, 'sort.field', 'Market Capitalization'],
  ])('%j is an error and not an empty result', async (body, place, field) => {
    expect(await call((await apiWith(STOCKS)).runScreen, { body })).toMatchObject({
      status: 422,
      json: { errors: [{ code: 'FIELD_NOT_AVAILABLE', in: place, message: `FIELD_NOT_AVAILABLE: ${field} (no fundamentals imported yet)` }] },
    });
  });

  it('names every mistake with its place', async () => {
    const { status, json } = await call((await apiWith(STOCKS)).runScreen, { body: { query: 'Close > 5 AND ROCEE > 22', universe: 'sector:Power', columns: ['Closs'] } });
    expect(status).toBe(400);
    expect(json.errors).toEqual([
      { code: 'UNKNOWN_FIELD', in: 'query', message: 'Unknown field "ROCEE".', position: 14, length: 5, expected: 'a field name', suggestion: 'Did you mean ROCE?' },
      { code: 'UNKNOWN_UNIVERSE', in: 'universe', message: 'Unknown universe "sector:Power".', position: 0, length: 12, expected: 'the id of a universe', suggestion: 'No index stands for this sector. Use the condition Sector = Power on another universe' },
      { code: 'UNKNOWN_FIELD', in: 'columns[0]', message: 'Unknown field "Closs".', position: 0, length: 5, expected: 'a field name', suggestion: 'Did you mean Close?' },
    ]);
  });

  const HOSTILE = "x'; DROP TABLE symbols; --";
  it.each([
    [{ query: `Close > 5; DROP TABLE symbols` }, 'SYNTAX'],
    [{ query: `Close > 5 OR 1=1` }, 'TYPE_MISMATCH'],
    [{ query: `Close > (SELECT max(close) FROM daily_bars)` }, 'UNKNOWN_FIELD'],
    [{ query: `Symbol = ${HOSTILE}` }, 'UNKNOWN_VALUE'],
    [{ query: `Symbol = "${HOSTILE}"` }, 'UNKNOWN_VALUE'],
    [{ query: `Sector IN ("Healthcare') OR ('1'='1")` }, 'UNKNOWN_VALUE'],
    [{ query: 'Close > 5', sort: { field: HOSTILE } }, 'UNKNOWN_FIELD'],
    [{ query: 'Close > 5', sort: { field: 'i.close; DROP TABLE symbols' } }, 'UNKNOWN_FIELD'],
    [{ query: 'Close > 5', sort: { field: 'Close', direction: 'desc; DROP TABLE symbols' } }, 'INVALID_REQUEST'],
    [{ query: 'Close > 5', columns: [`Close, (SELECT 1)`] }, 'UNKNOWN_FIELD'],
    [{ query: 'Close > 5', universe: `sector:${HOSTILE}` }, 'UNKNOWN_UNIVERSE'],
    [{ query: 'Close > 5', limit: '1; DROP TABLE symbols' }, 'INVALID_REQUEST'],
  ])('refuses the SQL in %j', async (body, code) => {
    const api = await apiWith(STOCKS);
    expect(await call(api.runScreen, { body })).toMatchObject({ status: 400, json: { errors: [{ code }] } });
    expect(await api.db.stock.count()).toBe(4);
  });

  it.each([
    [{ body: {} }, 400, 'query', 'Write the query as a text'],
    [{ body: { query: '' } }, 400, 'query', 'The query is empty.'],
    [{ body: { query: 'Close > 5', colums: [], univers: 'all' } }, 400, 'colums', 'Unknown name "colums". Known: query, universe, columns, sort, limit, offset, include_stale'],
    [{ body: { query: 'Close > 5', sort: { field: 'Close', dir: 'asc' } } }, 400, 'sort.dir', 'Unknown name "dir"'],
    [{ body: { query: 'Close > 5', sort: 'Close' } }, 400, 'sort', 'Write it like {"field": "Return 6M", "direction": "desc"}'],
    [{ body: { query: 'Close > 5', columns: ['Close', 7] } }, 400, 'columns[1]', 'Write the name of a field'],
    [{ body: { query: 'Close > 5', columns: Array(121).fill('Close') } }, 400, 'columns', 'At most 120 columns'],
    [{ body: { query: 'Close > 5', limit: 0 } }, 400, 'limit', 'At least 1'],
    [{ body: { query: 'Close > 5', offset: -1 } }, 400, 'offset', 'At least 0'],
    [{ body: { query: 'Close > 5', limit: 2.5 } }, 400, 'limit', 'Write a whole number'],
    [{ body: [] }, 400, undefined, 'Invalid input: expected object, received array'],
    [{ body: '' }, 400, undefined, 'The body is not valid JSON: Unexpected end of JSON input'],
    [{ body: '{"query":' }, 400, undefined, 'The body is not valid JSON: Unexpected end of JSON input'],
    [{ body: { query: 'Close > 5' }, search: '?include_stael=true' }, 400, 'include_stael', 'Unknown name "include_stael". Known: include_stale'],
    [{ body: { query: 'Close > 5' }, search: '?include_stale=yes' }, 400, 'include_stale', 'Write true or false'],
    [{ body: { query: 'Close > 5' }, headers: { 'Content-Type': 'text/plain' } }, 415, undefined, 'The body has to be JSON, with the header Content-Type: application/json'],
    [{ body: { query: `Close > ${' '.repeat(100_000)}5` } }, 413, undefined, 'The body has 100021 characters, and at most 100000 are allowed'],
  ])('refuses the request %#', async (request, status, place, message) => {
    const answer = await call((await apiWith(STOCKS)).runScreen, request as Call);
    expect(answer.status).toBe(status);
    expect(answer.json.errors[0]).toMatchObject({ message });
    expect(answer.json.errors[0].in).toBe(place);
  });

  it('says which command helps when the database is not ready', async () => {
    const db = await testDatabase();
    const empty = createApi(async () => db);
    expect(await call(empty.runScreen, { body: { query: 'Close > 5' } })).toMatchObject({ status: 503, json: { errors: [{ code: 'NOT_READY', message: 'The database holds no prices yet. Load them with: npm run sync -- backfill' }] } });
    for (const handler of [empty.listUniverses, empty.listSectorLeaders]) expect((await call(handler)).status).toBe(503);
    await addTradingDays(db, TODAY);
    expect(await call(empty.listUniverses)).toMatchObject({ status: 503, json: { errors: [{ message: 'No index list is loaded. Load them with: npm run constituents -- import' }] } });

    const none = createApi(async () => { throw new NotReadyError('There is no database yet. Run: npm run db:setup'); });
    expect(await call(none.runScreen, { body: { query: 'Close > 5' } })).toMatchObject({ status: 503, json: { errors: [{ code: 'NOT_READY', message: 'There is no database yet. Run: npm run db:setup' }] } });
  });

  it('keeps the details of a fault to its own log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = createApi(async () => { throw new Error('secret path /home/me'); });
    const { status, json } = await call(broken.runScreen, { body: { query: 'Close > 5' } });
    expect(status).toBe(500);
    expect(json).toEqual({ errors: [{ code: 'INTERNAL', message: 'Something went wrong in the server. Its log has the details' }] });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});

describe('POST /api/screen/validate', () => {
  it('gives the tree and runs nothing', async () => {
    const api = await apiWith(STOCKS);
    expect(await call(api.validateQuery, { body: { query: 'price > 5%' } })).toMatchObject({ status: 200, json: { valid: false } });
    expect((await call(api.validateQuery, { body: { query: 'rsi > 50' } })).json).toEqual({
      valid: true,
      runnable: true,
      query_canonical: 'RSI 14 > 50',
      ast: { version: 1, type: 'compare', operator: '>', left: { type: 'field', name: 'RSI 14' }, right: { type: 'number', value: 50 } },
      errors: [],
    });
  });

  it('gives the mistake with its position', async () => {
    const { status, json } = await call((await apiWith(STOCKS)).validateQuery, { body: { query: 'Close > 5 AND (RSI > 50' } });
    expect(status).toBe(200);
    expect(json).toEqual({ valid: false, runnable: false, query_canonical: null, ast: null, errors: [{ code: 'SYNTAX', in: 'query', message: 'The bracket opened at position 14 is never closed.', position: 23, length: 0, expected: ')', suggestion: 'Add a ) where the group ends' }] });
  });

  it('understands a query that cannot run yet, and says so', async () => {
    const { json } = await call((await apiWith(STOCKS)).validateQuery, { body: { query: 'ROCE > 15 AND ROE > 15 AND ROCE < 90' } });
    expect(json).toMatchObject({ valid: true, runnable: false, query_canonical: 'ROCE > 15 AND ROE > 15 AND ROCE < 90', ast: { type: 'and' } });
    expect(json.errors.map((error: { message: string; position: number }) => [error.message, error.position])).toEqual([['FIELD_NOT_AVAILABLE: ROCE (no fundamentals imported yet)', 0], ['FIELD_NOT_AVAILABLE: ROE (not offered in Screener export columns)', 14]]);
  });

  it('works before any price is loaded', async () => {
    const db = await testDatabase();
    expect((await call(createApi(async () => db).validateQuery, { body: { query: 'Close > 5' } })).json.valid).toBe(true);
  });
});

it('GET /api/fields: the same as docs/FIELDS.md, with what a query builder needs', async () => {
  const { json } = await call((await apiWith(STOCKS)).listFields);
  expect(json.fields.map(({ name, aliases, unit, source, available_now, label = '', formula, meaning }: Record<string, unknown>) => ({ name, aliases, unit, source, now: available_now, label, formula, meaning }))).toEqual(FIELDS.map(({ available, formula, ...field }) => ({ ...field, now: available === 'true', formula })));
  const byName = new Map<string, Record<string, unknown>>(json.fields.map((field: { name: string }) => [field.name, field]));
  expect(byName.get('ROCE')).toEqual({ name: 'ROCE', aliases: ['Return on capital employed'], type: 'number', unit: '%', source: 'Fundamental', available_now: false, unavailable_because: 'No fundamentals imported yet', meaning: '' });
  expect(byName.get('ROE')).toMatchObject({ available_now: false, unavailable_because: 'Not offered in Screener export columns' });
  expect(byName.get('Debt to Market Cap')).toMatchObject({ formula: 'Debt / Market Capitalization', unavailable_because: 'No fundamentals imported yet' });
  expect(byName.get('Delivery % 1M')).toMatchObject({ label: 'snapshot' });
  expect(['Return 1M', '% from 52w High', 'ROCE', 'Sales growth', 'Close'].map((name) => byName.get(name)!.sign)).toEqual(['change', 'distance', undefined, 'change', undefined]);
  expect(byName.get('Turnover')).toMatchObject({ available_now: false, unavailable_because: 'Not in nightly feed' });
  expect(byName.get('Close')).not.toHaveProperty('unavailable_because');
  expect(byName.get('Sector')).toMatchObject({ type: 'text', values: expect.arrayContaining(['Healthcare', 'Financials', 'Pharma', 'Power']) });
  expect(byName.get('Index')!.values).toHaveLength(30);
  for (const long of ['Symbol', 'Company Name']) expect(byName.get(long)).not.toHaveProperty('values');
  expect(json.operators).toEqual({ number: ['>', '<', '>=', '<=', '=', '!=', 'BETWEEN', 'NOT BETWEEN', 'IN', 'NOT IN'], text: ['=', '!=', 'IN', 'NOT IN'], arithmetic: ['+', '-', '*', '/'], logic: ['AND', 'OR', 'NOT'] });
});

it('GET /api/fields says when no stock has a value yet for a field that queries can use', async () => {
  const api = await apiWith(STOCKS);
  const field = async (name: string) => (await call(api.listFields)).json.fields.find((one: { name: string }) => one.name === name);
  expect(await field('Return 5Y')).toMatchObject({ available_now: true, unavailable_because: 'History not loaded yet' });
  await api.db.indicator.updateMany({ where: { symbol: 'SBIN' }, data: { ret5y: 0 } });
  expect(await field('Return 5Y')).not.toHaveProperty('unavailable_because');
  expect(await field('Return 3Y')).toMatchObject({ unavailable_because: 'History not loaded yet' });
});

it('GET /api/universes: how many stocks each has, and how many of them are stale', async () => {
  const api = await apiWith({ ...STOCKS, NODATA: {} });
  await api.db.marketIndex.update({ where: { name: 'Nifty Pharma' }, data: { constituentsAsOf: '2026-11-30' } });
  const { json } = await call(api.listUniverses);
  const universe = (id: string) => json.universes.find((one: { id: string }) => one.id === id);
  expect(universe('nifty500')).toEqual({ id: 'nifty500', name: 'Nifty 500', stocks: 5, stale: 2, members_as_of: TODAY });
  expect(universe('all')).toMatchObject({ stocks: 5, stale: 2, members_as_of: '2026-11-30' }); // As old as the oldest list in it.
  expect(universe('sector:Healthcare')).toMatchObject({ name: 'Nifty Healthcare Index', stocks: 2, stale: 1 });
  expect(universe('nifty50')).toEqual({ id: 'nifty50', name: 'Nifty 50', stocks: 0, stale: 0, members_as_of: null });
  expect(json).toMatchObject({ universes: { length: 24 }, warnings: [], ...LABELS });
});

it('GET /api/universes counts as POST /api/screen does', async () => {
  const api = await apiWith({ ...STOCKS, NODATA: { indices: ['Nifty Pharma'] } });
  const { json } = await call(api.listUniverses);
  const loaded = json.universes.filter((universe: { stocks: number }) => universe.stocks > 0);
  expect(loaded).toHaveLength(6);
  for (const { id, stocks, stale } of loaded) {
    expect((await call(api.runScreen, { body: { query: 'Close > 5', universe: id } })).json).toMatchObject({ universe: { id, stocks }, excluded: { stale } });
  }
});

describe('GET /api/sector-leaders', () => {
  async function ranked(): Promise<Api & { db: Db }> {
    const api = await apiWith({ ...STOCKS, CIPLA: { figures: { close: 50, pctFrom52wHigh: -4 }, indices: ['Nifty Healthcare Index'] }, MERGED: { figures: { unadjustedFields: 'pct_from_52w_high', unadjustedReason: 'Demerger on 2026-04-30' }, indices: ['Nifty Healthcare Index'] } });
    const year = weekdays('2025-12-24', TODAY);
    const index = (name: string, high: number) => indexBars(name, year, () => 90).map((bar, i) => (i === 100 ? { ...bar, high } : bar));
    await saveIndexBars(api.db, [...index('Nifty Healthcare Index', 92), ...index('Nifty Financial Services', 100), ...index('Nifty Bank', 95), ...index('Nifty Realty', 120)], 'test', { from: year[0]!, to: TODAY });
    return api;
  }

  it('ranks one index per sector, and the stocks in each by the same measure', async () => {
    const { json } = await call((await ranked()).listSectorLeaders);
    expect(json).toMatchObject({ top: 10, query_canonical: '% from 52w High >= -100', sort: { field: '% from 52w High', direction: 'desc' }, data_as_of: TODAY, survivorship_bias: LABELS.survivorship_bias, disclaimer: LABELS.disclaimer });
    expect(json.sectors.map((sector: Record<string, any>) => [sector.rank, sector.sector, sector.universe, sector.index, sector.values['% from 52w High'], sector.stocks.map((row: { symbol: string }) => row.symbol)])).toEqual([
      [1, 'Healthcare', 'sector:Healthcare', 'Nifty Healthcare Index', -2.1739, ['LAURUSLABS', 'CIPLA']],
      [2, 'Financials', 'sector:Financials', 'Nifty Financial Services', -10, ['SBIN']],
      [3, 'Realty', 'sector:Realty', 'Nifty Realty', -25, []],
    ]);
    const [healthcare, financials, realty] = json.sectors;
    expect(healthcare).toMatchObject({
      total_ranked: 2,
      total_stocks: 4,
      excluded: { stale: 1, missing_data: { '% from 52w High': 1 }, details: [{ symbols: ['BEHIND'] }, { reason: 'UNADJUSTED: Demerger on 2026-04-30, so there is no % from 52w High', symbols: ['MERGED'] }] },
      stocks: [{ as_of_date: TODAY, stale: false, values: { Close: 110, '% from 52w High': -0.522, 'RSI 14': 60 } }, {}],
    });
    expect(financials.sub_sectors).toMatchObject([{ index: 'Nifty Bank', as_of_date: TODAY, values: { Close: 90, '52w High': 95, '% from 52w High': -5.2632 } }]);
    expect(realty).toMatchObject({ stocks: [], blocked: 'The member list of Nifty Realty is not loaded. See: npm run constituents -- status' });
    expect(json.not_ranked).toHaveLength(8);
    expect(json.not_ranked).toContainEqual({ sector: 'Media', reason: 'no history loaded yet' });
  });

  it('passes on that the live feed gives another 52-week high, as for Chemicals', async () => {
    const api = await ranked();
    await api.db.dataIssue.create({ data: { kind: 'live feed disagrees', subject: 'Nifty Bank', date: TODAY, detail: '52-week high: 95.00 from daily bars, 97.10 live' } });
    const { json: { sectors: [healthcare, financials] } } = await call(api.listSectorLeaders);
    expect([healthcare.notes, financials.notes, financials.sub_sectors[0].notes]).toEqual([[], [], ["NSE's live feed disagreed on 2026-12-24. 52-week high: 95.00 from daily bars, 97.10 live"]]);
  });

  it('gives as many stocks as asked for', async () => {
    const api = await ranked();
    expect((await call(api.listSectorLeaders, { search: '?top=1' })).json).toMatchObject({ top: 1, sectors: [{ stocks: { length: 1 }, total_ranked: 2 }, {}, {}] });
    for (const top of ['0', '101', 'x', '1.5', '']) expect(await call(api.listSectorLeaders, { search: `?top=${top}` })).toMatchObject({ status: 400, json: { errors: [{ in: 'top', message: 'Write a whole number from 1 to 100' }] } });
  });

  it('can be repeated for one sector with POST /api/screen', async () => {
    const api = await ranked();
    const { json: leaders } = await call(api.listSectorLeaders);
    const [first] = leaders.sectors;
    const { json } = await call(api.runScreen, { body: { query: leaders.query_canonical, universe: first.universe, sort: leaders.sort, columns: Object.keys(first.stocks[0].values) } });
    expect(json.rows).toEqual(first.stocks);
  });
});

describe('/api/screens', () => {
  const MINE = { name: ' My momentum ', query: '6M return > 20 and price > 200 dma', universe: 'Nifty 200', columns: ['price', 'RSI'], sort: { field: '6M Return' }, limit: 20 };

  it('saves a screen with its query, tree, universe and columns, and gives it back', async () => {
    const api = await apiWith(STOCKS);
    const { status, json, headers } = await call(api.createScreen, { body: MINE });
    expect(status).toBe(201);
    expect(headers.get('location')).toBe(`/api/screens/${json.id}`);
    expect(json).toEqual({
      id: expect.any(Number), slug: null, prebuilt: false, name: 'My momentum', description: null,
      query: '6M return > 20 and price > 200 dma', query_canonical: 'Return 6M > 20 AND Close > DMA 200', ast: expect.objectContaining({ version: 1, type: 'and' }),
      universe: 'nifty200', columns: ['Close', 'RSI 14'], sort: { field: 'Return 6M', direction: 'desc' }, limit: 20,
      runnable: true, fields_without_data: [], pending: null, created_at: expect.any(String), updated_at: expect.any(String),
    });
    expect((await call(api.getScreen, { id: json.id })).json).toEqual(json);
    expect((await call(api.listScreens)).json).toEqual({ screens: [json] });
  });

  it('gives back parts that POST /api/screen takes as they are', async () => {
    const api = await apiWith(STOCKS);
    const { json } = await call(api.createScreen, { body: { name: 'All open', query: 'Close > 5' } });
    const { query, universe, columns, sort, limit } = json;
    expect({ universe, columns, sort, limit }).toEqual({ universe: 'nifty500', columns: null, sort: null, limit: null });
    expect(await call(api.runScreen, { body: { query, universe, columns, sort, limit } })).toMatchObject({ status: 200, json: { total_matched: 3 } });
  });

  it('keeps a query without data yet, and says that it cannot run', async () => {
    const { json } = await call((await apiWith(STOCKS)).createScreen, { body: { name: 'Value', query: 'PE < 15 AND ROCE > 18', columns: ['ROCE', 'Close'], sort: { field: 'Mcap' } } });
    expect(json).toMatchObject({ runnable: false, fields_without_data: ['Price to Earning', 'ROCE', 'Market Capitalization'] });
  });

  it('changes only what is sent, and null brings back the default', async () => {
    const api = await apiWith(STOCKS);
    const { json: before } = await call(api.createScreen, { body: { ...MINE, description: 'x' } });
    const change = async (body: object) => (await call(api.updateScreen, { id: before.id, body })).json;
    expect(await change({ name: 'Renamed' })).toEqual({ ...before, name: 'Renamed', updated_at: expect.any(String) });
    expect(await change({ query: 'RSI < 30', columns: null, limit: null, description: null })).toMatchObject({ name: 'Renamed', query: 'RSI < 30', query_canonical: 'RSI 14 < 30', ast: { type: 'compare' }, columns: null, limit: null, description: null, universe: 'nifty200', sort: before.sort });
    expect(await change({ sort: null, universe: null })).toMatchObject({ query: 'RSI < 30', sort: null, universe: 'nifty500' });
    expect(await change({ query: 'RSI <' })).toMatchObject({ errors: [{ code: 'SYNTAX', in: 'query' }] });
    expect((await call(api.getScreen, { id: before.id })).json.query).toBe('RSI < 30');
  });

  it('can rename a screen whose stock is no longer known', async () => {
    const api = await apiWith(STOCKS);
    const { json } = await call(api.createScreen, { body: { name: 'One', query: 'Symbol = SBIN' } });
    await api.db.$executeRaw`UPDATE saved_screens SET query = 'Symbol = GONE'`;
    expect((await call(api.updateScreen, { id: json.id, body: { name: 'Two' } })).json).toMatchObject({ name: 'Two', query: 'Symbol = GONE' });
    expect((await call(api.updateScreen, { id: json.id, body: { limit: 5 } })).status).toBe(200);
    expect((await call(api.updateScreen, { id: json.id, body: { columns: ['Close'] } })).json.errors).toMatchObject([{ code: 'UNKNOWN_VALUE' }]);
  });

  it('copies a screen, which then goes its own way', async () => {
    const api = await apiWith(STOCKS);
    const { json: original } = await call(api.createScreen, { body: MINE });
    const { status, json: copy, headers } = await call(api.cloneScreen, { id: original.id, body: {} });
    expect(status).toBe(201);
    expect(headers.get('location')).toBe(`/api/screens/${copy.id}`);
    expect(copy).toEqual({ ...original, id: copy.id, name: 'My momentum (copy)', created_at: copy.created_at, updated_at: copy.updated_at });
    expect((await call(api.cloneScreen, { id: original.id, body: { name: 'Mine too' } })).json.name).toBe('Mine too');
    await call(api.updateScreen, { id: copy.id, body: { query: 'RSI > 1' } });
    expect((await call(api.getScreen, { id: original.id })).json).toEqual(original);
  });

  it('deletes a screen', async () => {
    const api = await apiWith(STOCKS);
    const { json } = await call(api.createScreen, { body: MINE });
    expect(await call(api.deleteScreen, { id: json.id })).toMatchObject({ status: 204, json: undefined });
    for (const handler of [api.getScreen, api.deleteScreen, api.cloneScreen]) expect(await call(handler, { id: json.id, body: {} })).toMatchObject({ status: 404, json: { errors: [{ code: 'NOT_FOUND' }] } });
  });

  it.each(['0', '-1', 'abc', '99999999999999999999', "1' OR '1'='1", '1.5', ''])('has no screen %j', async (id) => {
    const api = await apiWith(STOCKS);
    await call(api.createScreen, { body: MINE });
    expect((await call(api.getScreen, { id })).status).toBe(404);
  });

  it.each([
    [{ query: 'Close > 5' }, 'name', 'Write the name as a text'],
    [{ name: '  ', query: 'Close > 5' }, 'name', 'The name is empty'],
    [{ name: 'x'.repeat(101), query: 'Close > 5' }, 'name', 'At most 100 characters'],
    [{ name: 'x' }, 'query', 'Write the query as a text'],
    [{ name: 'x', query: 'Clse > 5' }, 'query', 'Unknown field "Clse".'],
    [{ name: 'x', query: 'Close > 5', universe: 'none' }, 'universe', 'Unknown universe "none".'],
    [{ name: 'x', query: 'Close > 5', limit: 501 }, 'limit', 'At most 500. Use offset for the rows after them'],
    [{ name: 'x', query: 'Close > 5', slug: 'golden-cross' }, 'slug', 'Unknown name "slug". Known: name, description, query, universe, columns, sort, limit'],
  ])('refuses to save %#', async (body, place, message) => {
    const api = await apiWith(STOCKS);
    expect(await call(api.createScreen, { body })).toMatchObject({ status: 400, json: { errors: [{ in: place, message }] } });
    expect(await api.db.savedScreen.count()).toBe(0);
  });
});

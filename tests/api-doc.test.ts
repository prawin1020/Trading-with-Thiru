import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createApi } from '../src/api/index.ts';
import { inProject } from '../src/paths.ts';
import { call } from './call-api.ts';
import { addStocks, addTradingDays, NOW, TODAY, YESTERDAY, type TestStock } from './screen-fixture.ts';
import { rawBar, testDatabase } from './test-database.ts';

const DOC = readFileSync(inProject('docs', 'API.md'), 'utf8');

/** The part of docs/API.md under a heading, up to the next one of the same level. */
const section = (heading: string): string => DOC.split(/\n(?=##? )/).find((part) => part.startsWith(`## ${heading}\n`))!;
const examples = (text: string): any[] => [...text.matchAll(/```json\n(.*?)```/gs)].map((match) => JSON.parse(match[1]!));
/** What a curl command in the text sends. */
const sent = (text: string): any => JSON.parse(/-d '(.*?)'/s.exec(text)![1]!);
/** The names in the first column of a table. */
const listed = (text: string, title: string): string[] => {
  const table = text.slice(text.indexOf(`| ${title} |`)).split('\n\n')[0]!;
  return table.split('\n').slice(2).flatMap((row) => [...row.split('|')[1]!.matchAll(/`([^`]+)`/g)].map((match) => match[1]!));
};

async function exampleApi(more: Record<string, TestStock> = {}) {
  const db = await testDatabase();
  await addTradingDays(db, YESTERDAY, TODAY);
  await addStocks(db, {
    ALPHA: { figures: { close: 110, dma200: 90.5, rsi14: 62.3, pctFrom52wHigh: -0.52, volumeVs20d: 1.5 } },
    BETA: { figures: { close: 250, dma200: 240, rsi14: 55, pctFrom52wHigh: -4.8 } },
    GAMMA: { figures: { rsi14: 58, pctFrom52wHigh: 0 } },
    DELTA: { figures: { dma200: 90, rsi14: 60, pctFrom52wHigh: -1 }, date: YESTERDAY },
    ...more,
  });
  return { ...createApi(async () => db, () => NOW), db };
}

it('the example of a screen is what the API answers, and no part of it is left undescribed', async () => {
  const api = await exampleApi();
  const text = section('Running a query');
  const { json } = await call(api.runScreen, { body: sent(text) });
  expect(json).toMatchObject(examples(text)[0]);
  expect(listed(text, 'Answer').sort()).toEqual(Object.keys(json).sort());
  const parts = Object.fromEntries(listed(text, 'Request').map((part) => [part, null]));
  expect((await call(api.runScreen, { body: { ...parts, query: 'Close > 5' } })).status).toBe(200);
  expect((await call(api.runScreen, { body: { unknown: 1 } })).json.errors.at(-1).message).toBe(`Unknown name "unknown". Known: ${Object.keys(parts).join(', ')}`);
});

it('the other examples are true as well', async () => {
  const api = await exampleApi();
  const checking = section('Checking a query');
  expect((await call(api.validateQuery, { body: sent(checking) })).json).toEqual(examples(checking)[0]);

  const { fields } = (await call(api.listFields)).json;
  expect(fields).toContainEqual(examples(section('Fields, universes and sector leaders'))[0]);

  const { status, json: saved } = await call(api.createScreen, { body: sent(section('Saved screens')) });
  expect(status).toBe(201);
  expect(saved).toMatchObject({ runnable: true, columns: null, sort: { field: 'Return 6M', direction: 'desc' } });

  expect(await call(api.runScreen, { body: { query: 'ROCE > 22' } })).toMatchObject({ status: 422, json: examples(section('Errors'))[0] });

  const language = section('The query language');
  expect((await call(api.validateQuery, { body: { query: /`(Close > DMA 200 AND NOT RSI > 70)`/.exec(language)![1] } })).json.ast).toEqual(examples(language)[0]);
  for (const query of /```\n(.*?)```/s.exec(language)![1]!.trim().split('\n')) expect((await call(api.validateQuery, { body: { query } })).json).toMatchObject({ valid: true, runnable: true });
});

it('the example of a price history is true, and no part of it is left undescribed', async () => {
  const api = await exampleApi({ 'M&M': { figures: { close: 104 }, hasGap: true } });
  await api.db.dailyBar.create({ data: { ...rawBar(YESTERDAY, 200), symbol: 'M&M', source: 'test', fetchedAt: new Date(NOW) } });
  const event = { symbol: 'M&M', exDate: TODAY };
  await api.db.corporateAction.create({ data: { ...event, actionType: 'BONUS', purpose: 'Bonus 1:1', factor: 0.5 } });
  await api.db.priceAdjustment.create({ data: { ...event, status: 'applied', factor: 0.5, cumulativeFactor: 0.5, reason: 'Bonus 1:1' } });
  const text = section('Prices of one stock');
  const [example] = examples(text);
  const { json } = await call(api.getHistory, { symbol: 'M%26M', search: '?days=2' });
  expect(json).toMatchObject(example);
  const named = new Set([...text.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]!));
  expect(Object.keys(json).filter((key) => !(key in example) && !named.has(key))).toEqual([]);
  expect(listed(text, '`status`')).toEqual(['applied', 'ignored', 'unadjusted']);
});

it('every endpoint and every error code is described', () => {
  const routes = readdirSync(inProject('src', 'app', 'api'), { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('route.ts'));
  const endpoints = routes.flatMap((path) => {
    const address = `/api/${path.replaceAll('\\', '/').replace('/route.ts', '').replace(/\[(\w+)\]/, '<$1>')}`;
    return [...readFileSync(inProject('src', 'app', 'api', path), 'utf8').matchAll(/export const ([A-Z]+)/g)].map((match) => `${match[1]} ${address}`);
  });
  expect(listed(DOC, 'Endpoint').sort()).toEqual(endpoints.sort());

  const sources = [['query'], ['api'], ['screen']].flatMap((folder) => readdirSync(inProject('src', ...folder)).map((file) => readFileSync(inProject('src', ...folder, file), 'utf8')));
  const codes = new Set(sources.flatMap((source) => [...source.matchAll(/(?:code: |fail\(|\| )'([A-Z_]{5,})'/g)].map((match) => match[1]!)));
  expect(codes.size).toBeGreaterThan(12);
  expect([...section('Errors').matchAll(/^\| \d+ \| (.*?) \|/gm)].flatMap((row) => row[1]!.split(', ').map((code) => code.replaceAll('`', ''))).sort()).toEqual([...codes].sort());
});

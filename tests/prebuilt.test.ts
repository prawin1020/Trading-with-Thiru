import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createApi } from '../src/api/index.ts';
import { unavailableFields } from '../src/query/parser.ts';
import { inProject } from '../src/paths.ts';
import { DEFAULT_SORT } from '../src/screen/engine.ts';
import { PREBUILT_SCREENS, seedScreens } from '../src/screen/prebuilt.ts';
import { readScreen } from '../src/screen/request.ts';
import { createScreen, fieldsWithoutData, listScreens, toStore } from '../src/screen/saved.ts';
import { loadVocabulary } from '../src/screen/vocabulary.ts';
import { call } from './call-api.ts';
import { addStocks, addTradingDays, NOW, parse, TODAY, YESTERDAY, type TestStock } from './screen-fixture.ts';
import { testDatabase } from './test-database.ts';

const READY = ['Near 52W High Leaders', 'Golden Cross', 'Momentum 6M', 'Volume Breakout', 'Oversold Quality', 'Sector Leaders: Healthcare'];
const PENDING = ['Quality Compounders', 'Value', 'Low Debt Growth', 'Quality Momentum'];

describe('the pre-built screens', () => {
  it('can run, except for those that need fundamentals', async () => {
    const stored = await seedScreens(await testDatabase());
    expect(stored.map(({ name }) => name)).toEqual([...READY, ...PENDING]);
    expect(stored.filter((screen) => fieldsWithoutData(screen).length === 0).map(({ name }) => name)).toEqual(READY);
  });

  it('leave a condition out only as long as its field has no data', async () => {
    const db = await testDatabase();
    const pending = PREBUILT_SCREENS.filter((screen) => screen.pending);
    expect(pending.map(({ name }) => name)).toEqual(['Momentum 6M']);
    for (const screen of pending) expect(unavailableFields((await parse(db, screen.pending!)).fields)).not.toEqual([]);
  });

  it('stand in docs/PREBUILT_SCREENS.md with their exact query', () => {
    const doc = readFileSync(inProject('docs', 'PREBUILT_SCREENS.md'), 'utf8');
    const section = ({ slug, name, description, query, pending, universe, sort = DEFAULT_SORT, limit }: (typeof PREBUILT_SCREENS)[number]) => [
      `### ${name}`,
      `${description}.`,
      `\`\`\`\n${query}\n\`\`\``,
      `\`${slug}\`: universe \`${universe}\`, ${sort.direction === 'desc' ? 'highest' : 'lowest'} \`${sort.field}\` first${limit ? `, ${limit} rows` : ''}.`,
      ...(pending ? [`**Pending:** the condition \`${pending}\` joins the query once there are fundamentals (phase 5).`] : []),
    ].join('\n\n');
    const [ready, waiting] = doc.split('\n## Pending');
    for (const screen of PREBUILT_SCREENS) expect(READY.includes(screen.name) ? ready : waiting).toContain(`${section(screen)}\n`);
    expect(doc.match(/^### /gm)).toHaveLength(PREBUILT_SCREENS.length);
  });
});

describe('seedScreens', () => {
  it("brings the database up to date with the list, and leaves the user's own screens alone", async () => {
    const db = await testDatabase();
    const read = readScreen({ query: 'Close > 5' }, await loadVocabulary(db));
    if (!read.ok) throw new Error('unexpected');
    const mine = await createScreen(db, { name: 'Golden Cross', ...toStore({ query: 'Close > 5' }, read.screen) });

    const first = await seedScreens(db);
    const again = await seedScreens(db);
    expect(again.map(({ id, slug, query }) => ({ id, slug, query }))).toEqual(first.map(({ id, slug, query }) => ({ id, slug, query })));

    const [one, two] = PREBUILT_SCREENS;
    const changed = await seedScreens(db, [{ ...two!, query: 'RSI > 1', sort: undefined, pending: 'Mcap > 5' }]);
    expect(changed).toMatchObject([{ id: first[1]!.id, slug: two!.slug, query: 'RSI > 1', ast: { type: 'compare' }, sort: null, pending: 'Mcap > 5' }]);
    expect((await listScreens(db)).map(({ slug }) => slug)).toEqual([two!.slug, null]);
    expect((await listScreens(db)).at(-1)).toEqual(mine);
    expect(await seedScreens(db, [one!])).toHaveLength(1);
  });

  it('names the screen that has a mistake, and then changes nothing', async () => {
    const db = await testDatabase();
    const [one, two] = PREBUILT_SCREENS;
    await expect(seedScreens(db, [one!, { ...two!, query: 'Clse > 5' }])).rejects.toThrow('config/screens.json, Golden Cross: Unknown field "Clse".');
    expect(await listScreens(db)).toEqual([]);
  });
});

describe('through the API', () => {
  /** One stock for each screen that finds only that one. */
  const FOUND: Record<string, TestStock> = {
    LEADER: { industry: 'Power', figures: { pctFrom52wHigh: -2.9, volume: 1_001, avgVolume20d: 1_000, volumeVs20d: 1.001 } },
    CROSSED: { industry: 'Power', figures: { close: 121, dma50: 120, dma200: 119, rsi14: 50, pctFrom52wHigh: -20 } },
    MOVER: { industry: 'Power', figures: { ret6m: 20.1, close: 100, dma200: 99, pctFrom52wHigh: -20 } },
    BREAKOUT: { industry: 'Power', figures: { volume: 3_001, avgVolume20d: 1_000, volumeVs20d: 3.001, ret1d: 3.1, pctFrom52wHigh: -20 } },
    OVERSOLD: { industry: 'Power', figures: { rsi14: 34.9, close: 100, dma200: 99, pctFrom52wHigh: -20 } },
    MEDICINE: { figures: { pctFrom52wHigh: -100 }, indices: ['Nifty Healthcare Index'] },
  };

  it('each finds the right stocks when its parts are sent to POST /api/screen as they are', async () => {
    const db = await testDatabase();
    await addTradingDays(db, YESTERDAY, TODAY);
    await addStocks(db, FOUND);
    await seedScreens(db);
    const api = createApi(async () => db, () => NOW);
    const { json: { screens } } = await call(api.listScreens);
    const results: Record<string, string[]> = {};
    for (const { name, runnable, query, universe, columns, sort, limit } of screens) {
      const { status, json } = await call(api.runScreen, { body: { query, universe, columns, sort, limit } });
      expect(status).toBe(runnable ? 200 : 422);
      if (runnable) results[name] = json.rows.map((row: { symbol: string }) => row.symbol);
      else expect(json.errors[0].message).toMatch(/^FIELD_NOT_AVAILABLE: .* \(fundamentals not loaded, Phase 5\)$/);
    }
    expect(results).toEqual({
      'Near 52W High Leaders': ['LEADER'], 'Golden Cross': ['CROSSED'], 'Momentum 6M': ['MOVER'], 'Volume Breakout': ['BREAKOUT'], 'Oversold Quality': ['OVERSOLD'], 'Sector Leaders: Healthcare': ['MEDICINE'],
    });
  });

  it('they cannot be changed or deleted, only copied', async () => {
    const db = await testDatabase();
    await seedScreens(db);
    const api = createApi(async () => db);
    const { json: original } = await call(api.getScreen, { id: 'momentum-6m' });
    expect(original).toMatchObject({ slug: 'momentum-6m', prebuilt: true, pending: 'Market Cap > 1000', runnable: true });
    expect((await call(api.getScreen, { id: original.id })).json).toEqual(original);

    const refused = { status: 409, json: { errors: [{ code: 'PREBUILT', message: '"Momentum 6M" is a pre-built screen and stays as it is', suggestion: 'Make a copy of your own with POST /api/screens/momentum-6m/clone' }] } };
    for (const id of ['momentum-6m', original.id]) {
      expect(await call(api.updateScreen, { id, body: { name: 'x' } })).toMatchObject(refused);
      expect(await call(api.deleteScreen, { id })).toMatchObject(refused);
    }

    const { status, json: copy } = await call(api.cloneScreen, { id: 'momentum-6m', body: {} });
    expect(status).toBe(201);
    expect(copy).toEqual({ ...original, id: copy.id, slug: null, prebuilt: false, name: 'Momentum 6M (copy)', pending: null, created_at: copy.created_at, updated_at: copy.updated_at });
    expect(await call(api.updateScreen, { id: copy.id, body: { query: 'Return 6M > 30' } })).toMatchObject({ status: 200, json: { query: 'Return 6M > 30' } });
    expect((await call(api.getScreen, { id: 'momentum-6m' })).json).toEqual(original);
  });
});

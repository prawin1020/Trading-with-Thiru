import { describe, expect, it } from 'vitest';
import { BENCHMARK } from '../src/db/calendar.ts';
import type { Db } from '../src/db/client.ts';
import type { CorporateAction } from '../src/market/adjust.ts';
import { SourceUnavailableError, type PriceProvider, type RawBar } from '../src/providers/price-provider.ts';
import { updateCalls } from '../src/sync/budget.ts';
import { syncConfig } from '../src/sync/config.ts';
import { runDaily } from '../src/sync/daily.ts';
import { derive } from '../src/sync/derive.ts';
import { saveActions, saveIndexBars, saveStockBars } from '../src/sync/store.ts';
import { fakeProvider, indexBars, stockBars, weekdays, type Market } from './fake-provider.ts';
import { setMembers, testDatabase } from './test-database.ts';

/** Friday, the last day in the database before each test. The market goes on until Wednesday the 23rd. */
const FRIDAY = '2026-12-18';
const DAYS = weekdays('2026-11-02', '2026-12-23');
const evening = (date: string) => Date.parse(`${date}T19:00+05:30`);

interface Setup {
  symbols: string[];
  /** Replaces a stock's ordinary bars. */
  bars?: Record<string, RawBar[]>;
  actions?: Record<string, CorporateAction[]>;
  today: string;
}

/** A database that is complete up to Friday, and a market that has moved on to `today`. */
async function setup({ symbols, bars = {}, actions = {}, today }: Setup) {
  const market: Market = {
    today,
    stocks: Object.fromEntries(symbols.map((symbol) => [symbol, bars[symbol] ?? stockBars(DAYS, () => 100)])),
    indices: { [BENCHMARK]: indexBars(BENCHMARK, DAYS, (_, i) => 20_000 + i), 'Nifty Bank': indexBars('Nifty Bank', DAYS, () => 50_000) },
    actions,
  };
  const db = await testDatabase();
  await setMembers(db, { 'Nifty 500': symbols });
  const covered = { from: DAYS[0]!, to: FRIDAY };
  const known = <B extends { date: string }>(all: B[]) => all.filter((bar) => bar.date <= FRIDAY);
  await saveIndexBars(db, Object.values(market.indices).flatMap(known), 'fake', covered);
  for (const symbol of symbols) {
    await saveStockBars(db, symbol, { bars: known(market.stocks[symbol]!) }, 'fake', covered);
    await saveActions(db, symbol, [], { from: '2021-12-18', to: FRIDAY });
  }
  await derive(db, symbols);
  return { db, market, ...fakeProvider(market, { quotesPerCall: 12 }) };
}

const names = (count: number) => Array.from({ length: count }, (_, i) => `S${100 + i}`);
const count = (calls: string[], what: string) => calls.filter((call) => call.startsWith(what)).length;
const figures = (db: Db, symbol: string) => db.indicator.findFirstOrThrow({ where: { symbol }, orderBy: { date: 'desc' } });

describe('on a normal day', () => {
  it('adds the day for all stocks with a few bulk calls and the 25 routine checks', async () => {
    const { db, provider, calls } = await setup({ symbols: names(30), today: '2026-12-21' });
    const result = await runDaily(db, provider, evening('2026-12-21'));
    expect(calls.filter((call) => !call.startsWith('actions'))).toEqual(['available', 'index day 2026-12-21', 'index day 2026-12-20', 'quotes 12', 'quotes 12', 'quotes 6']);
    expect(count(calls, 'actions')).toBe(syncConfig.actionRefreshesPerDay);
    expect(calls.length + 3).toBe(updateCalls(30, 1, provider.limits) + 1); // 3 to connect, and 1 more after a weekend.
    expect(result).toEqual({ day: '2026-12-21', newDays: ['2026-12-21'], actionsChecked: 25, incomplete: [], neverLoaded: [], stopped: undefined });
    expect(await db.indicator.count({ where: { date: '2026-12-21' } })).toBe(30);
    expect(await db.indexBar.count({ where: { date: '2026-12-21' } })).toBe(2);
  });

  it('asks for nothing when it runs again, or at the weekend, or before the evening', async () => {
    const { db, provider, calls } = await setup({ symbols: ['A'], today: FRIDAY });
    await runDaily(db, provider, evening('2026-12-20'));
    await runDaily(db, provider, Date.parse('2026-12-21T17:30+05:30'));
    expect(calls).toEqual([]);

    const later = await setup({ symbols: ['A'], today: '2026-12-21' });
    await runDaily(later.db, later.provider, evening('2026-12-21'));
    const before = later.calls.length;
    expect(await runDaily(later.db, later.provider, evening('2026-12-21'))).toMatchObject({ day: '2026-12-21', newDays: [] });
    expect(later.calls).toHaveLength(before);
  });

  it('finds out about a holiday with a single call', async () => {
    const { db, provider, calls } = await setup({ symbols: ['A', 'B'], today: FRIDAY });
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ day: FRIDAY, newDays: [], stopped: undefined });
    expect(calls).toEqual(['available']);
  });

  it('checks every stock in turn', async () => {
    const { db, market, provider, calls } = await setup({ symbols: names(40), today: '2026-12-21' });
    for (const today of ['2026-12-21', '2026-12-22']) {
      market.today = today;
      await runDaily(db, provider, evening(today));
    }
    expect(new Set(calls.filter((call) => call.startsWith('actions'))).size).toBe(40);
  });

  it('waits while NSE has loaded shares but not indices', async () => {
    const { db, market, provider, calls } = await setup({ symbols: ['A'], today: '2026-12-21' });
    const { indices } = market;
    market.indices = Object.fromEntries(Object.entries(indices).map(([name, bars]) => [name, bars.filter((bar) => bar.date <= FRIDAY)]));
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ day: FRIDAY, newDays: [] });
    expect(calls).toEqual(['available', 'index day 2026-12-21']);
    market.indices = indices;
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ day: '2026-12-21' });
  });

  it('does not take old quotes for a day on which no stock traded', async () => {
    const { db, market, provider, calls } = await setup({ symbols: names(30), today: '2026-12-21' });
    const { stocks } = market;
    market.stocks = Object.fromEntries(Object.entries(stocks).map(([name, bars]) => [name, bars.filter((bar) => bar.date <= FRIDAY)]));
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ incomplete: names(30), stopped: expect.stringContaining('for most stocks still an older price') });
    market.stocks = stocks;
    calls.length = 0;
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ incomplete: [], stopped: undefined });
    expect(calls).toEqual(['available', 'quotes 12', 'quotes 12', 'quotes 6']);
    expect(await db.dailyBar.count({ where: { date: '2026-12-21' } })).toBe(30);
  });

  it('does not spend a call on every stock while the newest day is still incomplete', async () => {
    // Shares are there up to Tuesday, indices up to Monday. Bulk quotes would answer for Tuesday, and Monday would cost one call each.
    const { db, market, provider, calls } = await setup({ symbols: names(5), today: '2026-12-22' });
    market.indices = Object.fromEntries(Object.entries(market.indices).map(([name, bars]) => [name, bars.filter((bar) => bar.date <= '2026-12-21')]));
    expect(await runDaily(db, provider, evening('2026-12-22'))).toMatchObject({ day: FRIDAY, newDays: [] });
    expect(count(calls, 'history')).toBe(0);
  });

  it('fetches an index that the list for the day lacks from its own history', async () => {
    const { db, provider, calls } = await setup({ symbols: ['A'], today: '2026-12-22' });
    const { indexDay } = provider;
    provider.indexDay = async (date) => (await indexDay(date)).filter((bar) => bar.index !== 'Nifty Bank' || bar.date !== '2026-12-21');
    await runDaily(db, provider, evening('2026-12-22'));
    expect(calls.filter((call) => /^index Nifty/.test(call))).toEqual(['index Nifty Bank 2026-12-22']);
    const bars = await db.indexBar.findMany({ where: { index: { name: 'Nifty Bank' }, date: { gt: FRIDAY } }, orderBy: { date: 'asc' } });
    expect(bars.map((bar) => bar.date)).toEqual(['2026-12-21', '2026-12-22']);
  });

  it('goes on with a stock that has left the index', async () => {
    const { db, provider } = await setup({ symbols: ['A', 'LEFT'], today: '2026-12-21' });
    await setMembers(db, { 'Nifty 500': ['A'] });
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ day: '2026-12-21', incomplete: [] });
    expect(await figures(db, 'LEFT')).toMatchObject({ date: '2026-12-21', close: 100 });
  });

  it('counts a stock without trading as up to date', async () => {
    const { db, provider, calls } = await setup({ symbols: ['A', 'HALTED'], bars: { HALTED: stockBars(DAYS.filter((day) => day <= FRIDAY), (_, i) => 100 + i) }, today: '2026-12-21' });
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ incomplete: [], stopped: undefined });
    expect(count(calls, 'history')).toBe(0);
    expect((await figures(db, 'HALTED')).date).toBe(FRIDAY); // So no screen for the 21st shows it.
  });
});

describe('after missed days', () => {
  it('fetches the days in between stock by stock, and nothing twice', async () => {
    const { db, provider, calls } = await setup({ symbols: ['A', 'B', 'C'], today: '2026-12-23' });
    const result = await runDaily(db, provider, evening('2026-12-23'));
    expect(result).toMatchObject({ newDays: ['2026-12-21', '2026-12-22', '2026-12-23'], incomplete: [] });
    expect(calls.filter((call) => /^(quotes|history)/.test(call))).toEqual(['history A 2026-12-23', 'history B 2026-12-23', 'history C 2026-12-23']);
    expect(await db.dailyBar.count({ where: { date: { gt: FRIDAY } } })).toBe(9);
  });

  it('stops when the budget is used up, and carries on the next time', async () => {
    const { db, provider, calls, hooks } = await setup({ symbols: names(10), today: '2026-12-22' });
    hooks.before = (call, n) => {
      if (n > 9) throw new SourceUnavailableError("Today's budget of 9 calls to NSE is used up.");
    };
    const first = await runDaily(db, provider, evening('2026-12-22'));
    expect(first.stopped).toContain('budget');
    const history = count(calls, 'history');
    expect(first.incomplete).toHaveLength(10 - (history - 1)); // The last of them was refused.
    // Complete stocks can be screened already. For the others the newest day is held back, because one before it is missing.
    expect(await db.indicator.count({ where: { date: '2026-12-22' } })).toBe(history - 1);

    hooks.before = () => {};
    const second = await runDaily(db, provider, evening('2026-12-22'));
    expect(second).toMatchObject({ day: '2026-12-22', newDays: [], incomplete: [], stopped: undefined });
    expect(count(calls, 'history')).toBe(10 + 1);
    expect(await db.indicator.count({ where: { date: '2026-12-22' } })).toBe(10);
  });
});

describe('on the day of a split', () => {
  const halved = stockBars(DAYS, (day) => (day < '2026-12-21' ? 100 : 50));
  const bonus: CorporateAction = { exDate: '2026-12-21', actionType: 'BONUS', purpose: 'Bonus 1:1', adjustmentFactor: 0.5 };

  it('checks the stock at once and shows no crash', async () => {
    const { db, provider, calls } = await setup({ symbols: [...names(26), 'ZBONUS'], bars: { ZBONUS: halved }, actions: { ZBONUS: [bonus] }, today: '2026-12-21' });
    await runDaily(db, provider, evening('2026-12-21'));
    expect(calls.find((call) => call.startsWith('actions'))).toBe('actions ZBONUS');
    expect(await figures(db, 'ZBONUS')).toMatchObject({ date: '2026-12-21', ret1d: 0, ret1m: 0, pctFrom52wHigh: 0, unadjustedFields: null });
  });

  it('checks it even if the source gives no previous close', async () => {
    const { db, provider, calls } = await setup({ symbols: [...names(26), 'ZBONUS'], bars: { ZBONUS: halved.map((bar) => ({ ...bar, prevClose: null })) }, today: '2026-12-21' });
    await runDaily(db, provider, evening('2026-12-21'));
    expect(calls.find((call) => call.startsWith('actions'))).toBe('actions ZBONUS');
  });

  it('checks it before the days that other stocks lack, which may use up the budget', async () => {
    const { db, provider, calls } = await setup({ symbols: ['A', 'ZBONUS'], bars: { ZBONUS: halved }, today: '2026-12-21' });
    await db.syncState.updateMany({ where: { name: 'A' }, data: { coveredTo: '2026-12-17' } });
    await runDaily(db, provider, evening('2026-12-21'));
    const order = calls.filter((call) => /^(actions|history)/.test(call));
    expect(order.slice(0, 2)).toEqual(['actions ZBONUS', 'history A 2026-12-21']);
  });

  it('checks it straight after its own history when days were missed', async () => {
    const { db, provider, calls } = await setup({ symbols: ['ABONUS', 'B'], bars: { ABONUS: halved }, actions: { ABONUS: [bonus] }, today: '2026-12-22' });
    expect(await runDaily(db, provider, evening('2026-12-22'))).toMatchObject({ actionsChecked: 2 }); // It, and B in the routine round.
    const order = calls.filter((call) => /^(actions|history)/.test(call));
    expect(order).toEqual(['history ABONUS 2026-12-22', 'actions ABONUS', 'history B 2026-12-22', 'actions B']);
    expect(await figures(db, 'ABONUS')).toMatchObject({ date: '2026-12-22', ret1m: 0, unadjustedFields: null });
  });

  describe('when the whole market opens 5% higher', () => {
    const up = stockBars(DAYS, (day) => (day < '2026-12-21' ? 100 : 105));
    const rally = async (setup: { db: Db; provider: PriceProvider }) => {
      const { indexDay } = setup.provider;
      setup.provider.indexDay = async (date) => (await indexDay(date)).map((bar) => (bar.date === '2026-12-21' && bar.index === BENCHMARK ? { ...bar, open: 21_000, close: 20_600, high: 21_000, pctChange: 3 } : bar));
      return runDaily(setup.db, setup.provider, evening('2026-12-21'));
    };

    it('does not check every stock', async () => {
      const symbols = names(30);
      const market = await setup({ symbols, bars: Object.fromEntries(symbols.map((symbol) => [symbol, up])), today: '2026-12-21' });
      expect(await rally(market)).toMatchObject({ actionsChecked: syncConfig.actionRefreshesPerDay, incomplete: [] });
      expect(await market.db.indicator.count({ where: { date: '2026-12-21', unadjustedFields: null } })).toBe(30);
    });

    it('still finds a small bonus, though its price hardly moved', async () => {
      const oneForTen = stockBars(DAYS, (day) => (day < '2026-12-21' ? 100 : 96));
      const market = await setup({ symbols: [...names(26), 'ZBONUS'], bars: { ZBONUS: oneForTen }, today: '2026-12-21' });
      await rally(market);
      expect(market.calls.find((call) => call.startsWith('actions'))).toBe('actions ZBONUS');
    });
  });

  it('marks the stock while NSE has not listed the event yet, and corrects it later', async () => {
    const { db, market, provider } = await setup({ symbols: ['ZBONUS'], bars: { ZBONUS: halved }, today: '2026-12-21' });
    await runDaily(db, provider, evening('2026-12-21'));
    expect(await figures(db, 'ZBONUS')).toMatchObject({ ret1d: null, pctFrom52wHigh: null, unadjustedReason: '-50.0% opening gap with no recorded cause on 2026-12-21' });
    market.actions.ZBONUS = [bonus];
    market.today = '2026-12-22';
    await runDaily(db, provider, evening('2026-12-22'));
    expect(await figures(db, 'ZBONUS')).toMatchObject({ ret1w: 0, pctFrom52wHigh: 0, unadjustedFields: null });
  });

  it('asks only once an evening when the answer cannot be used', async () => {
    const { db, provider, calls, hooks } = await setup({ symbols: ['ZBONUS'], bars: { ZBONUS: halved }, today: '2026-12-21' });
    hooks.before = (call) => {
      if (call.startsWith('actions')) throw new Error('Unexpected response');
    };
    await runDaily(db, provider, evening('2026-12-21'));
    const before = calls.length;
    await runDaily(db, provider, evening('2026-12-21'));
    expect(calls).toHaveLength(before);
    expect((await figures(db, 'ZBONUS')).unadjustedReason).toContain('not yet checked');
  });

  it('still checks the stock on the next run if the budget ended in between', async () => {
    const { db, provider, hooks } = await setup({ symbols: ['ZBONUS'], bars: { ZBONUS: halved }, actions: { ZBONUS: [bonus] }, today: '2026-12-21' });
    hooks.before = (call) => {
      if (call.startsWith('actions')) throw new SourceUnavailableError('budget');
    };
    await runDaily(db, provider, evening('2026-12-21'));
    expect(await figures(db, 'ZBONUS')).toMatchObject({ pctFrom52wHigh: null, unadjustedReason: '-50.0% opening gap not yet checked against corporate actions on 2026-12-21' });
    hooks.before = () => {};
    await runDaily(db, provider, evening('2026-12-21'));
    expect(await figures(db, 'ZBONUS')).toMatchObject({ pctFrom52wHigh: 0, unadjustedFields: null });
  });
});

describe('trouble with single stocks', () => {
  it('notes a renamed stock and leaves it alone until the next day', async () => {
    const { db, market, provider, calls } = await setup({ symbols: ['A', 'GONE'], today: '2026-12-21' });
    delete market.stocks.GONE;
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ day: '2026-12-21', incomplete: ['GONE'] });
    expect(await db.syncState.findMany({ where: { error: { not: null } } })).toMatchObject([{ name: 'GONE', coveredTo: FRIDAY, error: expect.stringContaining('renamed or delisted') }]);
    expect(count(calls, 'history')).toBe(0);
    const before = calls.length;
    await runDaily(db, provider, evening('2026-12-21'));
    expect(calls).toHaveLength(before);
  });

  it('tries a stock again on the next new day after its history could not be read', async () => {
    const { db, market, provider, hooks } = await setup({ symbols: ['A', 'B'], today: '2026-12-22' });
    hooks.before = (call) => {
      if (call.startsWith('history B')) throw new Error('Unexpected response');
    };
    expect(await runDaily(db, provider, evening('2026-12-22'))).toMatchObject({ incomplete: ['B'] });
    hooks.before = () => {};
    market.today = '2026-12-23';
    misquote(provider, { B: { close: 101 } }); // Nothing to compare it with, as the day before is missing.
    expect(await runDaily(db, provider, evening('2026-12-23'))).toMatchObject({ day: '2026-12-23', incomplete: [] });
    const bars = await db.dailyBar.findMany({ where: { symbol: 'B', date: { gt: FRIDAY } }, orderBy: { date: 'asc' } });
    expect(bars.map(({ date, close }) => `${date} ${close}`)).toEqual(['2026-12-21 100', '2026-12-22 100', '2026-12-23 100']);
  });

  it('takes a stock back when NSE knows it again', async () => {
    const { db, market, provider } = await setup({ symbols: ['A', 'B'], today: '2026-12-21' });
    const { B } = market.stocks;
    delete market.stocks.B;
    for (const today of ['2026-12-21', '2026-12-22']) {
      market.today = today;
      expect(await runDaily(db, provider, evening(today))).toMatchObject({ day: today, incomplete: ['B'] });
    }
    market.stocks.B = B!;
    market.today = '2026-12-23';
    expect(await runDaily(db, provider, evening('2026-12-23'))).toMatchObject({ incomplete: [] });
  });

  /** Quotes that show something else than the history does. */
  function misquote(provider: PriceProvider, wrong: Record<string, Partial<RawBar>>) {
    const { latestBars } = provider;
    provider.latestBars = async (symbols) => new Map([...(await latestBars(symbols))].map(([symbol, bar]) => [symbol, { ...bar, ...wrong[symbol] }]));
  }

  it.each([
    ['same-day settlement of two shares', { close: 77, volume: 2 }],
    ['a block deal, which names the last block deal as its previous close', { close: 887, prevClose: 86.97, volume: 250 }],
  ])("does not store a side market's price: %s", async (_market, wrong) => {
    for (const others of [[], names(11)]) {
      const { db, provider, calls } = await setup({ symbols: [...others, 'VEDL'], today: '2026-12-21' });
      misquote(provider, { VEDL: wrong });
      await runDaily(db, provider, evening('2026-12-21'));
      expect(calls.filter((call) => call.startsWith('history'))).toEqual(['history VEDL 2026-12-21']);
      expect(await figures(db, 'VEDL')).toMatchObject({ date: '2026-12-21', close: 100 });
    }
  });

  it('trusts the quotes when all stocks name another previous close, because NSE left out a session', async () => {
    const { db, provider, calls } = await setup({ symbols: names(12), today: '2026-12-21' });
    misquote(provider, Object.fromEntries(names(12).map((symbol) => [symbol, { prevClose: 99 }])));
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ day: '2026-12-21', incomplete: [] });
    expect(count(calls, 'history')).toBe(0);
  });

  it('does not mistake many stocks that lack days for a session that NSE left out', async () => {
    const lagging = names(8);
    const moving = Object.fromEntries(lagging.map((symbol) => [symbol, stockBars(DAYS, (_, i) => 100 + i)]));
    const { db, market, provider, hooks } = await setup({ symbols: [...lagging, 'T1', 'T2', 'VEDL'], bars: moving, today: '2026-12-22' });
    hooks.before = (call) => {
      if (call.startsWith('history S')) throw new Error('Unexpected response');
    };
    expect((await runDaily(db, provider, evening('2026-12-22'))).incomplete).toEqual(lagging);
    hooks.before = () => {};
    market.today = '2026-12-23';
    misquote(provider, { VEDL: { close: 887, prevClose: 86.97, volume: 250 } });
    expect(await runDaily(db, provider, evening('2026-12-23'))).toMatchObject({ incomplete: [] });
    expect(await figures(db, 'VEDL')).toMatchObject({ date: '2026-12-23', close: 100 });
  });

  it('gives up when all of them fail', async () => {
    const { db, provider, calls, hooks } = await setup({ symbols: names(15), today: '2026-12-22' });
    hooks.before = (call) => {
      if (call.startsWith('history')) throw new Error('Unexpected response');
    };
    expect((await runDaily(db, provider, evening('2026-12-22'))).stopped).toContain('10 in a row failed');
    expect(count(calls, 'history')).toBe(10);
  });

  it('reports stocks that are in a list but were never loaded', async () => {
    const { db, provider, calls } = await setup({ symbols: ['A'], today: '2026-12-21' });
    await setMembers(db, { 'Nifty Bank': ['LATER'] });
    expect(await runDaily(db, provider, evening('2026-12-21'))).toMatchObject({ incomplete: [], neverLoaded: ['LATER'] });
    expect(calls.filter((call) => call.includes('LATER'))).toEqual([]);
  });
});

it('sends you to the backfill when there is nothing to add to', async () => {
  const { provider } = fakeProvider({ today: FRIDAY, stocks: {}, indices: {}, actions: {} });
  await expect(runDaily(await testDatabase(), provider, evening('2026-12-21'))).rejects.toThrow('npm run sync -- backfill');
});

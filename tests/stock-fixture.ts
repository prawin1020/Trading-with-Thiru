import type { Db } from '../src/db/client.ts';
import type { CorporateAction } from '../src/market/adjust.ts';
import type { RawBar } from '../src/providers/price-provider.ts';
import { derive } from '../src/sync/derive.ts';
import { saveActions, saveIndexBars, saveStockBars } from '../src/sync/store.ts';
import { indexBars } from './fake-provider.ts';
import { setMembers } from './test-database.ts';

export const action = (exDate: string, actionType: string, purpose: string, adjustmentFactor = 1): CorporateAction => ({ exDate, actionType, purpose, adjustmentFactor });

/** Stores a stock's bars and actions as the sync would. */
export async function store(db: Db, symbol: string, bars: RawBar[], actions: CorporateAction[] = [], actionsTo = bars.at(-1)!.date) {
  const [from, to] = [bars[0]!.date, bars.at(-1)!.date];
  await setMembers(db, { 'Nifty 50': [symbol] });
  await saveIndexBars(db, indexBars('Nifty 50', bars.map((bar) => bar.date), () => 100), 'NSE MCP', { from, to });
  await saveStockBars(db, symbol, { bars }, 'NSE MCP', { from, to });
  await saveActions(db, symbol, actions, { from: '2021-12-27', to: actionsTo });
  return derive(db, [symbol]);
}

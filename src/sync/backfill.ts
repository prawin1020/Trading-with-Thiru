import type { Db } from '../db/client.ts';
import { SourceUnavailableError, type PriceProvider } from '../providers/price-provider.ts';
import { MAX_FAILURES_IN_A_ROW } from './config.ts';
import { derive } from './derive.ts';
import { loadActions, loadHistory } from './load.ts';
import type { WorkItem } from './plan.ts';
import { recordError } from './store.ts';

export interface BackfillHooks {
  onDone(item: WorkItem, callsLeft: number): void;
  onFailed(item: WorkItem, reason: string): void;
  /** The source cannot answer now. The job goes on by itself at `until`. */
  onWait(reason: string, until: Date): void;
  /** Resolves early, by rejecting, when the job is told to stop. */
  sleep(ms: number): Promise<void>;
  signal?: AbortSignal;
}

const OUTAGE_PAUSE_MS = 5 * 60_000;
const MAX_WAITS_IN_A_ROW = 4;

/**
 * Works through the plan. Everything fetched is saved at once together with how
 * far it reaches, so the job can be killed at any moment: planned again, it
 * carries on with the first thing that is missing.
 */
export async function runBackfill(db: Db, provider: PriceProvider, items: WorkItem[], hooks: BackfillHooks): Promise<{ failed: number }> {
  let callsLeft = items.reduce((sum, item) => sum + item.calls, 0);
  let failed = 0;
  let failuresInARow = 0;
  let waits = 0;

  for (const item of items) {
    for (;;) {
      try {
        await loadItem(db, provider, item, hooks.signal);
        callsLeft -= item.calls;
        failuresInARow = 0;
        waits = 0;
        hooks.onDone(item, callsLeft);
        break;
      } catch (error) {
        if (hooks.signal?.aborted) throw error;
        const reason = error instanceof Error ? error.message : String(error);
        if (error instanceof SourceUnavailableError) {
          if (++waits > MAX_WAITS_IN_A_ROW) throw error;
          const until = error.retryAt ?? new Date(Date.now() + OUTAGE_PAUSE_MS);
          hooks.onWait(reason, until);
          await hooks.sleep(until.getTime() - Date.now());
          continue; // The same item again: it goes on from the last chunk saved.
        }
        await recordError(db, item.kind, item.name, reason);
        callsLeft -= item.calls;
        failed++;
        hooks.onFailed(item, reason);
        if (++failuresInARow >= MAX_FAILURES_IN_A_ROW) {
          throw new Error(`${MAX_FAILURES_IN_A_ROW} in a row failed, so this is not about single stocks. The last one, ${item.name}: ${reason}`);
        }
        break;
      }
    }
  }
  return { failed };
}

async function loadItem(db: Db, provider: PriceProvider, { kind, name, goal }: WorkItem, signal?: AbortSignal): Promise<void> {
  await loadHistory(db, provider, kind, name, goal, signal);
  if (kind === 'index') return;
  const state = await db.syncState.findUniqueOrThrow({ where: { kind_name: { kind, name } } });
  if (!state.actionsFrom) await loadActions(db, provider, name, goal.to);
  await derive(db, [name]);
}

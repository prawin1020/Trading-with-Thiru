import { CallLog } from '../db/call-log.ts';
import { openDatabase, type Db } from '../db/client.ts';
import { connectToNse } from '../mcp/nse.ts';
import { MIN_CALL_INTERVAL_MS, syncConfig } from '../sync/config.ts';

/** The database, and connections to NSE that log every request there under this job's name. */
export async function openNse(job: string) {
  const db: Db = await openDatabase();
  const log = new CallLog(db, { job, dailyBudget: syncConfig.dailyCallBudget, minIntervalMs: MIN_CALL_INTERVAL_MS });
  const connections = connectToNse(log);
  return {
    db,
    log,
    connections,
    async close() {
      await Promise.all(Object.values(connections).map((connection) => connection.close()));
      await db.$disconnect();
    },
  };
}

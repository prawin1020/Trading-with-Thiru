import { openDatabase, type Db } from '../db/client.ts';

/** One connection for all requests. It is kept outside the module, because the web server loads modules more than once. */
const shared = globalThis as { indiaScreenerDatabase?: Promise<Db> };

export function sharedDatabase(): Promise<Db> {
  shared.indiaScreenerDatabase ??= openDatabase().catch((error: unknown) => {
    delete shared.indiaScreenerDatabase; // Or the server would have to be restarted once the database is there.
    throw error;
  });
  return shared.indiaScreenerDatabase;
}

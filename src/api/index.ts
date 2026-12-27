import type { Db } from '../db/client.ts';
import { sharedDatabase } from './database.ts';
import { savedScreensApi } from './screens.ts';
import { screeningApi } from './screening.ts';

/** Every handler takes a web `Request` and gives a `Response`, so it runs without a server as well. */
export const createApi = (open: () => Promise<Db>, now: () => number = Date.now) => ({ ...screeningApi(open, now), ...savedScreensApi(open) });

/** The one that src/app/api puts on the web. */
export const api = createApi(sharedDatabase);

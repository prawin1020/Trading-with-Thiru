import * as z from 'zod';
import config from '../../config/screens.json' with { type: 'json' };
import type { Db } from '../db/client.ts';
import { readScreen } from './request.ts';
import { listScreens, toStore, type StoredScreen } from './saved.ts';
import { loadVocabulary } from './vocabulary.ts';

const schema = z.array(
  z.strictObject({
    /** Stands for the screen in addresses, so it must never change. The letter in front keeps it apart from a number. */
    slug: z.string().regex(/^[a-z][a-z0-9-]*$/),
    name: z.string(),
    description: z.string(),
    query: z.string(),
    /** A condition that is left out of the query until its field has data. */
    pending: z.string().optional(),
    universe: z.string(),
    columns: z.array(z.string()).optional(),
    sort: z.strictObject({ field: z.string(), direction: z.enum(['asc', 'desc']) }).optional(),
    limit: z.int().min(1).max(500).optional(),
  }),
);

/** docs/PREBUILT_SCREENS.md describes them. */
export const PREBUILT_SCREENS = schema.parse(config);

/** Brings the pre-built screens in the database up to date with this list. The user's own screens stay as they are. */
export async function seedScreens(db: Db, screens = PREBUILT_SCREENS): Promise<StoredScreen[]> {
  const vocabulary = await loadVocabulary(db);
  const rows = screens.map(({ slug, name, description, pending = null, limit = null, ...texts }) => {
    const read = readScreen(texts, vocabulary);
    if (!read.ok) throw new Error(`config/screens.json, ${name}: ${read.problems[0]!.message}`);
    return { slug, name, description, pending, limit, ...toStore(texts, read.screen) };
  });
  await db.$transaction(async (queries) => {
    await queries.savedScreen.deleteMany({ where: { slug: { not: null, notIn: rows.map(({ slug }) => slug) } } });
    for (const row of rows) await queries.savedScreen.upsert({ where: { slug: row.slug }, create: row, update: row });
  });
  return (await listScreens(db)).filter((screen) => screen.slug !== null);
}

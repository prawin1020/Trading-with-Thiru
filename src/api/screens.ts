import * as z from 'zod';
import type { Db } from '../db/client.ts';
import { Prisma } from '../db/generated/client.ts';
import type { Vocabulary } from '../query/parser.ts';
import { print } from '../query/print.ts';
import { readScreen, type ScreenTexts } from '../screen/request.ts';
import { createScreen, deleteScreen, fieldsWithoutData, findScreen, listScreens, toStore, updateScreen, type StoredScreen } from '../screen/saved.ts';
import { loadVocabulary } from '../screen/vocabulary.ts';
import { endpoint, HttpError, readBody, reply } from './http.ts';
import { screenParts } from './screening.ts';
import type { SavedScreenInfo, ScreensAnswer } from './types.ts';

const name = z.string('Write the name as a text').trim().min(1, 'The name is empty').max(100, 'At most 100 characters');
const newScreen = z.strictObject({ name, description: z.string().max(1_000, 'At most 1000 characters').nullish(), ...screenParts });
const changes = newScreen.partial();
const copy = z.strictObject({ name: name.optional() });

type One = { id: string };

/** Saved screens. One with a field that has no data at the moment can be saved too, and says that it cannot run. */
export function savedScreensApi(open: () => Promise<Db>) {
  const find = async (db: Db, key: string): Promise<StoredScreen> => {
    const screen = await findScreen(db, key);
    if (!screen) throw new HttpError(404, [{ code: 'NOT_FOUND', message: `There is no screen "${key}"`, suggestion: 'GET /api/screens lists them' }]);
    return screen;
  };
  const findOwn = async (db: Db, key: string): Promise<StoredScreen> => {
    const screen = await find(db, key);
    if (screen.slug !== null) throw new HttpError(409, [{ code: 'PREBUILT', message: `"${screen.name}" is a pre-built screen and stays as it is`, suggestion: `Make a copy of your own with POST /api/screens/${screen.slug}/clone` }]);
    return screen;
  };
  const check = async (db: Db, texts: ScreenTexts) => {
    const read = readScreen(texts, await loadVocabulary(db));
    if (!read.ok) throw new HttpError(400, read.problems);
    return toStore(texts, read.screen);
  };

  return {
    /** GET /api/screens */
    listScreens: endpoint(async () => {
      const db = await open();
      const vocabulary = await loadVocabulary(db);
      return reply<ScreensAnswer>({ screens: (await listScreens(db)).map((screen) => present(screen, vocabulary)) });
    }),

    /** POST /api/screens */
    createScreen: endpoint(async (request) => {
      const { name, description, limit, ...parts } = await readBody(request, newScreen);
      const db = await open();
      const screen = await createScreen(db, { name, description: description ?? null, limit: limit ?? null, ...(await check(db, given(parts))) });
      return created(db, screen);
    }),

    /** GET /api/screens/:id */
    getScreen: endpoint<One>(async (_, { id }) => {
      const db = await open();
      return reply(present(await find(db, id), await loadVocabulary(db)));
    }),

    /** PATCH /api/screens/:id. What is left out stays, and null brings back the default. */
    updateScreen: endpoint<One>(async (request, { id }) => {
      const { name, description, limit, ...parts } = await readBody(request, changes);
      const db = await open();
      const screen = await findOwn(db, id);
      const { query, universe, columns, sort } = screen;
      // A new name must not fail because of an old query, so that is only read again when a part of it changes.
      const changed = Object.keys(parts).length > 0 ? await check(db, given({ query, universe, columns, sort, ...parts })) : {};
      return reply(present(await updateScreen(db, screen.id, { name, description, limit, ...changed }), await loadVocabulary(db)));
    }),

    /** DELETE /api/screens/:id */
    deleteScreen: endpoint<One>(async (_, { id }) => {
      const db = await open();
      await deleteScreen(db, (await findOwn(db, id)).id);
      return new Response(null, { status: 204 });
    }),

    /** POST /api/screens/:id/clone */
    cloneScreen: endpoint<One>(async (request, { id }) => {
      const body = await readBody(request, copy);
      const db = await open();
      const { name, description, query, ast, universe, columns, sort, limit } = await find(db, id); // Not `pending`, which is about the original only.
      const data = { description, query, ast: json(ast), universe, columns: columns ? json(columns) : Prisma.DbNull, sort: sort ? json(sort) : Prisma.DbNull, limit };
      return created(db, await createScreen(db, { name: body.name ?? `${name} (copy)`, ...data }));
    }),
  };
}

const json = (value: unknown) => value as Prisma.InputJsonValue;

/** The same parts without those that are null. */
const given = ({ query, universe, columns, sort }: { query?: string; universe?: string | null; columns?: string[] | null; sort?: ScreenTexts['sort'] | null }): ScreenTexts => ({
  query: query!,
  universe: universe ?? undefined,
  columns: columns ?? undefined,
  sort: sort ?? undefined,
});

const created = async (db: Db, screen: StoredScreen) => reply(present(screen, await loadVocabulary(db)), 201, { Location: `/api/screens/${screen.id}` });

/** `query`, `universe`, `columns`, `sort` and `limit` can be sent to POST /api/screen as they are. */
function present(screen: StoredScreen, vocabulary: Vocabulary): SavedScreenInfo {
  const { id, slug, name, description, query, ast, universe, columns, sort, limit, pending, createdAt, updatedAt } = screen;
  const missing = fieldsWithoutData(screen, vocabulary);
  return {
    id,
    slug,
    prebuilt: slug !== null,
    name,
    description,
    query,
    query_canonical: print(ast).text,
    ast,
    universe,
    columns,
    sort,
    limit,
    runnable: missing.length === 0,
    fields_without_data: missing,
    pending,
    created_at: createdAt.toISOString(),
    updated_at: updatedAt.toISOString(),
  };
}

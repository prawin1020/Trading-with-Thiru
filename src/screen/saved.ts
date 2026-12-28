import type { Db } from '../db/client.ts';
import { Prisma, type SavedScreen } from '../db/generated/client.ts';
import { fieldsIn, type Query } from '../query/ast.ts';
import type { Vocabulary } from '../query/parser.ts';
import type { Sort } from './engine.ts';
import type { Screen, ScreenTexts } from './request.ts';

/** A screen as the database keeps it, with its JSON columns in their real types. */
export type StoredScreen = Omit<SavedScreen, 'ast' | 'columns' | 'sort'> & { ast: Query; columns: string[] | null; sort: Sort | null };

const typed = (row: SavedScreen) => row as unknown as StoredScreen;

/** Pre-built ones first, each group from oldest to newest. */
export async function listScreens(db: Db): Promise<StoredScreen[]> {
  const rows = (await db.savedScreen.findMany({ orderBy: { id: 'asc' } })).map(typed);
  return [...rows.filter((row) => row.slug !== null), ...rows.filter((row) => row.slug === null)];
}

/** By its number, or by its short name for a pre-built one. */
export async function findScreen(db: Db, key: string): Promise<StoredScreen | undefined> {
  const row = await db.savedScreen.findUnique({ where: /^\d{1,9}$/.test(key) ? { id: Number(key) } : { slug: key } });
  return row ? typed(row) : undefined;
}

/** What is kept of a screen: the query as typed with its tree, and the choices that were made. Those left open stay open. */
export function toStore(texts: ScreenTexts, screen: Screen) {
  return {
    query: texts.query,
    ast: screen.query.ast as unknown as Prisma.InputJsonObject,
    universe: screen.universe.id,
    columns: texts.columns ? screen.columns : Prisma.DbNull,
    sort: texts.sort ? (screen.sort as unknown as Prisma.InputJsonObject) : Prisma.DbNull,
  };
}

/** The fields of a stored screen that have no data at the moment, because of which it cannot run. */
export function fieldsWithoutData({ ast, columns, sort }: StoredScreen, { fields }: Pick<Vocabulary, 'fields'>): string[] {
  const used = new Set([...fieldsIn(ast), ...(columns ?? []), ...(sort ? [sort.field] : [])]);
  return [...used].filter((name) => fields.get(name)?.missing !== null);
}

export const createScreen = async (db: Db, data: Prisma.SavedScreenCreateInput): Promise<StoredScreen> => typed(await db.savedScreen.create({ data }));
export const updateScreen = async (db: Db, id: number, data: Prisma.SavedScreenUpdateInput): Promise<StoredScreen> => typed(await db.savedScreen.update({ where: { id }, data }));
export const deleteScreen = async (db: Db, id: number): Promise<void> => void (await db.savedScreen.delete({ where: { id } }));

import type { Db } from '../db/client.ts';
import { LEADER_SECTORS, NARROWER_SECTORS, sectorOf } from '../market/sectors.ts';
import { Names } from '../query/names.ts';
import type { Vocabulary } from '../query/parser.ts';
import { Manifest } from '../universe/manifest.ts';
import { fieldsNow, NEWEST_IMPORT, newestImport } from './fundamentals.ts';

/** What a query can name: every field, the stocks in the database with their industries, the index lists the app knows, and the ratings in the newest export. */
export async function loadVocabulary(db: Db): Promise<Vocabulary> {
  const stocks = await db.stock.findMany({ orderBy: { symbol: 'asc' }, select: { symbol: true, name: true, industry: true } });
  const industries = [...new Set([...LEADER_SECTORS.map(({ industry }) => industry), ...stocks.flatMap(({ industry }) => industry ?? [])])].sort();
  const sectors = industries.map((industry) => {
    const { aliases = [] } = LEADER_SECTORS.find((leader) => leader.industry === industry) ?? {};
    return { name: sectorOf(industry), aliases: [industry, ...aliases] };
  });
  const ratings = await db.$queryRaw<{ text: string }[]>`SELECT DISTINCT text FROM fundamental_values WHERE snapshot_id = ${NEWEST_IMPORT} AND field = 'Credit rating' ORDER BY text`;
  const narrower = NARROWER_SECTORS.map(({ sector }) => ({ name: sector }));
  return {
    fields: new Names(fieldsNow(await newestImport(db))),
    values: {
      Symbol: new Names(stocks.map(({ symbol }) => ({ name: symbol }))),
      'Company Name': new Names(stocks.flatMap(({ name }) => (name === null ? [] : { name, aliases: [name.replace(/ Ltd\.?$/, '')] }))),
      Sector: new Names([...sectors, ...narrower].sort((a, b) => (a.name < b.name ? -1 : 1))),
      Industry: new Names(industries.map((name) => ({ name }))),
      Index: new Names(new Manifest().entries.map(({ index }) => ({ name: index }))),
      'Credit rating': new Names(ratings.map(({ text }) => ({ name: text }))),
    },
  };
}

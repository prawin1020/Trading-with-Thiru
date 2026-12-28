import * as z from 'zod';
import { newestDay } from '../db/calendar.ts';
import { NotReadyError, snapshot, type Db, type Queries } from '../db/client.ts';
import { DISCLAIMER, survivorshipNote } from '../labels.ts';
import type { IsoDate } from '../market/dates.ts';
import { sectorOf } from '../market/sectors.ts';
import { COMPARATORS } from '../query/ast.ts';
import { signOf, type Field } from '../query/fields.ts';
import { parseQuery, unavailableFields, type Vocabulary } from '../query/parser.ts';
import { fieldsWithoutValues } from '../screen/compile.ts';
import { newestImport } from '../screen/fundamentals.ts';
import { DEFAULT_SORT, runScreen, screenStocks, warnAboutAge, type FieldValue, type ScreenResult, type ScreenRow } from '../screen/engine.ts';
import { describeAdjustment, stockHistory } from '../screen/history.ts';
import { liveFeedNotes, whyNoFigures } from '../screen/members.ts';
import { readScreen } from '../screen/request.ts';
import { rankSectors, type IndexStanding } from '../screen/sectors.ts';
import { priceSources } from '../screen/sources.ts';
import { describeUniverses, findUniverse, membersKnownSince, type Universe } from '../screen/universe.ts';
import { loadVocabulary } from '../screen/vocabulary.ts';
import { endpoint, HttpError, readBody, readSearch, reply } from './http.ts';
import type { Excluded, FieldInfo, FundamentalsInfo, FieldsAnswer, HistoryAnswer, IndexInfo, Labels, Row, ScreenAnswer, SectorInfo, SectorLeadersAnswer, UniversesAnswer, ValidationAnswer } from './types.ts';

/** What the parts of a screen look like in a request. Null means the same as leaving a part out. */
export const screenParts = {
  query: z.string('Write the query as a text'),
  universe: z.string('Write the id of a universe, such as nifty500').nullish(),
  columns: z.array(z.string('Write the name of a field'), 'Write a list of field names').max(120, 'At most 120 columns').nullish(),
  sort: z.strictObject({ field: z.string('Write the name of a field'), direction: z.enum(['asc', 'desc'], 'Write asc or desc').default('desc') }, 'Write it like {"field": "Return 6M", "direction": "desc"}').nullish(),
  limit: z.int('Write a whole number').min(1, 'At least 1').max(500, 'At most 500. Use offset for the rows after them').nullish(),
};
const screenBody = z.strictObject({
  ...screenParts,
  offset: z.int('Write a whole number').min(0, 'At least 0').nullish(),
  include_stale: z.boolean('Write true or false').nullish(),
});
const screenSearch = z.strictObject({ include_stale: z.enum(['true', 'false'], 'Write true or false').optional() });
const historySearch = z.strictObject({ days: z.string().regex(/^[1-9]\d{0,3}$/, 'Write a whole number of days, up to 9999').default('365').transform(Number) });
const leadersSearch = z.strictObject({ top: z.string().regex(/^([1-9]\d?|100)$/, 'Write a whole number from 1 to 100').default('10').transform(Number) });

const DEFAULT_LIMIT = 50;

/** Meets every stock with a known distance from its high, since a price cannot fall by more than 100%. */
export const RANKED_BY_DISTANCE = '% from 52w High >= -100';
const LEADER_COLUMNS = ['Close', '% from 52w High', '52w High', 'Return 1D', 'Return 1M', 'Return 3M', 'RSI 14', 'DMA 200'];

/** Everything that reads the market. It works on the local database alone. */
export function screeningApi(open: () => Promise<Db>, now: () => number) {
  return {
    /** POST /api/screen */
    runScreen: endpoint(async (request) => {
      const started = performance.now();
      const search = readSearch(request, screenSearch);
      const body = await readBody(request, screenBody);
      const db = await open();
      const read = readScreen({ query: body.query, universe: body.universe ?? undefined, columns: body.columns ?? undefined, sort: body.sort ?? undefined }, await loadVocabulary(db));
      if (!read.ok) throw new HttpError(400, read.problems);
      const { unavailable, ...screen } = read.screen;
      if (unavailable.length > 0) throw new HttpError(422, unavailable);

      const options = { limit: body.limit ?? DEFAULT_LIMIT, offset: body.offset ?? 0, includeStale: search.include_stale ? search.include_stale === 'true' : (body.include_stale ?? false) };
      const result = await runScreen(db, { ...screen, ...options }, now());
      return reply<ScreenAnswer>({
        rows: result.rows.map(presentRow),
        total_matched: result.matched,
        total_tested: result.tested,
        excluded: presentExcluded(result),
        query_canonical: screen.query.canonical,
        ast: screen.query.ast,
        universe: { id: screen.universe.id, name: screen.universe.name, stocks: result.stocks },
        columns: screen.columns,
        sort: screen.sort,
        limit: options.limit,
        offset: options.offset,
        include_stale: options.includeStale,
        warnings: result.warnings,
        ...(await labels(db, result.day, result.membersKnownSince)),
        took_ms: Number((performance.now() - started).toFixed(1)),
      });
    }),

    /** POST /api/screen/validate. A query with mistakes is a valid question, so the answer is a 200 that lists them. */
    validateQuery: endpoint(async (request) => {
      const { query } = await readBody(request, z.strictObject({ query: screenParts.query }));
      const result = parseQuery(query, await loadVocabulary(await open()));
      const errors = result.ok ? unavailableFields(result.query.fields) : result.errors;
      return reply<ValidationAnswer>({
        valid: result.ok,
        runnable: errors.length === 0,
        query_canonical: result.ok ? result.query.canonical : null,
        ast: result.ok ? result.query.ast : null,
        errors: errors.map((error) => ({ in: 'query', ...error })),
      });
    }),

    /** GET /api/fields */
    listFields: endpoint(async () => {
      const db = await open();
      const { fields, values } = await loadVocabulary(db);
      const empty = await fieldsWithoutValues(db);
      return reply<FieldsAnswer>({ fields: fields.entries.map((field) => presentField(field, values, empty)), operators: OPERATORS });
    }),

    /** GET /api/universes */
    listUniverses: endpoint(async () => snapshot(await open(), async (db) => {
      const day = await newestDay(db);
      const universes = await describeUniverses(db, day);
      return reply<UniversesAnswer>({
        universes: universes.map(({ id, name, stocks, stale, membersAsOf }) => ({ id, name, stocks, stale, members_as_of: membersAsOf })),
        warnings: warnAboutAge(day, now()),
        ...(await labels(db, day, await membersKnownSince(db))),
      });
    })),

    /** GET /api/stock/:symbol/history */
    getHistory: endpoint<{ symbol: string }>(async (request, params) => {
      const { days } = readSearch(request, historySearch);
      const symbol = decoded(params.symbol).toUpperCase();
      return snapshot(await open(), async (db) => {
        const day = await newestDay(db);
        const history = await stockHistory(db, symbol, days);
        if (!history) throw new HttpError(404, [{ code: 'NOT_FOUND', message: `There is no stock "${symbol}"`, suggestion: "The database holds only the stocks of NSE's index lists" }]);
        const { stock, asOf, historyFrom, prices, actions, adjustments } = history;
        const stale = asOf === null || asOf < day;
        return reply<HistoryAnswer>({
          symbol,
          company: stock.name,
          sector: stock.industry === null ? null : sectorOf(stock.industry),
          as_of_date: asOf,
          stale,
          history_from: historyFrom,
          days,
          prices: prices.map(({ date, close, dma50, dma200 }) => ({ date, close: round(close), dma_50: round(dma50), dma_200: round(dma200) })),
          corporate_actions: actions.map(({ exDate, actionType, purpose }) => ({ ex_date: exDate, type: actionType, purpose })),
          adjustments: adjustments.map(({ exDate, status, factor, reason }) => ({ ex_date: exDate, status, factor: round(factor), reason })),
          notes: [...(stale ? [`STALE: ${(await whyNoFigures(db, day))(symbol)}`] : []), ...adjustments.map(describeAdjustment)],
          ...(await labels(db, day, await membersKnownSince(db))),
        });
      });
    }),

    /** GET /api/sector-leaders */
    listSectorLeaders: endpoint(async (request) => {
      const { top } = readSearch(request, leadersSearch);
      const db = await open();
      const query = parseQuery(RANKED_BY_DISTANCE, await loadVocabulary(db));
      if (!query.ok) throw new Error(query.errors[0]!.message);
      return snapshot(db, async (queries) => {
        const day = await newestDay(queries);
        const leadersIn = async (universe: Universe) => {
          try {
            const result = await screenStocks(queries, { query: query.query, universe, columns: LEADER_COLUMNS, sort: DEFAULT_SORT, limit: top, offset: 0, includeStale: false }, now());
            return { stocks: result.rows.map(presentRow), total_ranked: result.matched, total_stocks: result.stocks, excluded: presentExcluded(result) };
          } catch (error) {
            if (error instanceof NotReadyError) return { stocks: [], total_ranked: 0, total_stocks: 0, blocked: error.message };
            throw error;
          }
        };
        const { ranked, unranked } = await rankSectors(queries, day);
        const notes = await liveFeedNotes(queries, ranked.flatMap(({ index, subSectors }) => [index, ...subSectors.map((sub) => sub.index)]));
        const sectors: SectorInfo[] = [];
        for (const { sector, subSectors, ...own } of ranked) {
          const universe = findUniverse(`sector:${sector}`)!;
          sectors.push({ rank: sectors.length + 1, sector, universe: universe.id, ...presentIndex(own, day, notes), sub_sectors: subSectors.map((sub) => presentIndex(sub, day, notes)), ...(await leadersIn(universe)) });
        }
        return reply<SectorLeadersAnswer>({
          sectors,
          not_ranked: unranked.map(({ name, reason }) => ({ sector: name, reason })),
          top,
          query_canonical: query.query.canonical, // With a sector's universe, this gives its list of stocks.
          sort: DEFAULT_SORT,
          warnings: warnAboutAge(day, now()),
          ...(await labels(queries, day, await membersKnownSince(queries))),
        });
      });
    }),
  };
}

/** The symbol in an address, where the & of M&M is written %26. Next.js hands it over as it stands there. */
function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part; // Such as a lone %. No stock is called that either.
  }
}

const TEXT_OPERATORS = ['=', '!=', 'IN', 'NOT IN'];
const OPERATORS = { number: [...COMPARATORS, 'BETWEEN', 'NOT BETWEEN', 'IN', 'NOT IN'], text: TEXT_OPERATORS, arithmetic: ['+', '-', '*', '/'], logic: ['AND', 'OR', 'NOT'] };

function presentField({ name, aliases, unit, source, missing, label, formula, meaning }: Field, values: Vocabulary['values'], empty: string[]): FieldInfo {
  const reason = missing?.label ?? (empty.includes(name) ? 'History not loaded yet' : undefined);
  const known = values[name]?.entries.map((entry) => entry.name);
  return {
    name,
    aliases,
    type: unit === 'text' ? 'text' : 'number',
    unit,
    source,
    ...(signOf({ name, unit }) && { sign: signOf({ name, unit }) }),
    available_now: missing === null,
    ...(reason && { unavailable_because: reason }),
    ...(label && { label }),
    ...(formula && { formula }),
    meaning,
    ...(known && known.length > 0 && !['Symbol', 'Company Name'].includes(name) && { values: known }), // Those two would be a list of every stock.
  };
}

/** Four decimals are more than anyone reads, and hide the noise of calculating with fractions. */
const round = <T extends FieldValue>(value: T): T => (typeof value === 'number' ? (Number(value.toFixed(4)) as T) : value);

const presentValues = (values: Record<string, FieldValue>) => Object.fromEntries(Object.entries(values).map(([name, value]) => [name, round(value)]));

const presentRow = ({ symbol, company, sector, asOf, stale, values, notes }: ScreenRow): Row => ({ symbol, company, sector, as_of_date: asOf, stale, values: presentValues(values), notes });

const presentExcluded = ({ excluded: { stale, missing, missingReasons, noResult, details } }: ScreenResult): Excluded => ({
  stale,
  missing_data: missing,
  missing_data_reasons: missingReasons,
  no_result: noResult,
  details: details.map(({ reason, stale, asOf, symbols }) => ({ reason, stale, as_of_date: asOf, symbols })),
});

const presentIndex = ({ index, close, pctFromHigh, high, highOn, ret1d, ret1m, ret3m, ret1y }: IndexStanding, day: IsoDate, notes: Map<string, string>): IndexInfo => ({
  index,
  as_of_date: day,
  values: presentValues({ Close: close, '% from 52w High': pctFromHigh, '52w High': high, 'Return 1D': ret1d, 'Return 1M': ret1m, 'Return 3M': ret3m, 'Return 1Y': ret1y }),
  high_52w_on: highOn,
  notes: notes.has(index) ? [notes.get(index)!] : [],
});

async function fundamentalsInfo(db: Queries): Promise<FundamentalsInfo | null> {
  const imported = await newestImport(db);
  if (!imported) return null;
  const { asOf, source, synthetic, scope, stocks, importedAt } = imported;
  return { as_of: asOf, source, badge: synthetic ? 'SYNTHETIC FIXTURE' : 'SNAPSHOT', synthetic, scope, stocks, imported_at: importedAt.toISOString() };
}

/** Where the numbers come from, how old they are, and what they must not be used for. Part of every answer with market data. */
async function labels(db: Queries, day: IsoDate, since: IsoDate): Promise<Labels> {
  const sources = await priceSources(db, day);
  return {
    data_as_of: day,
    fundamentals: await fundamentalsInfo(db),
    sources: sources.map(({ provider, firstFetched, lastFetched }) => ({ provider, badge: 'EOD', as_of_date: day, first_fetched_at: firstFetched.toISOString(), last_fetched_at: lastFetched.toISOString() })),
    survivorship_bias: { members_known_since: since, note: survivorshipNote(since) },
    disclaimer: DISCLAIMER.replace('\n', ' '),
  };
}

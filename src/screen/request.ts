import type { QueryErrorCode } from '../query/errors.ts';
import { either } from '../query/errors.ts';
import { whyNotAvailable, type Field } from '../query/fields.ts';
import { Names } from '../query/names.ts';
import { parseQuery, unavailableFields, type ParsedQuery, type Vocabulary } from '../query/parser.ts';
import { DEFAULT_SORT, type Sort } from './engine.ts';
import { findUniverse, UNIVERSES, type Universe } from './universe.ts';

/** What someone writes to describe a screen. Only the query is needed. */
export interface ScreenTexts {
  query: string;
  universe?: string;
  columns?: string[];
  sort?: { field: string; direction?: Sort['direction'] };
}

/** One thing that is wrong with a request. */
export interface Problem {
  code: QueryErrorCode | 'UNKNOWN_UNIVERSE';
  /** The part of the request: `query`, `universe`, `columns[2]` or `sort.field`. */
  in: string;
  message: string;
  /** Where in that part. */
  position: number;
  length: number;
  expected: string;
  suggestion: string;
}

export interface Screen {
  query: ParsedQuery;
  universe: Universe;
  columns: string[];
  sort: Sort;
  /** The fields without data yet. The screen is understood and can be saved, but it cannot run. */
  unavailable: Problem[];
}

export const DEFAULT_UNIVERSE = 'nifty500';

/** Every row has these three anyway. */
const IN_EVERY_ROW = ['Symbol', 'Company Name', 'Sector'];

const universeIds = new Names(UNIVERSES.map(({ id }) => ({ name: id })));

/** Looks up every name in a request, and reports all that is wrong with it at once. */
export function readScreen(texts: ScreenTexts, vocabulary: Vocabulary): { ok: true; screen: Screen } | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const parsed = parseQuery(texts.query, vocabulary);
  if (!parsed.ok) problems.push(...parsed.errors.map((error) => ({ in: 'query', ...error })));

  const universe = findUniverse(texts.universe ?? DEFAULT_UNIVERSE);
  if (!universe) problems.push(unknownUniverse(texts.universe!, vocabulary));

  const unavailable: Problem[] = parsed.ok ? unavailableFields(parsed.query.fields).map((error) => ({ in: 'query', ...error })) : [];
  const findField = (text: string, place: string): Field | undefined => {
    const field = vocabulary.fields.get(text);
    if (!field) problems.push(unknownField(text, place, vocabulary));
    else if (!field.availableNow) {
      unavailable.push({
        ...{ code: 'FIELD_NOT_AVAILABLE', in: place, message: `FIELD_NOT_AVAILABLE: ${field.name} (${whyNotAvailable(field).reason})`, position: 0, length: text.length },
        ...{ expected: 'a field that is available now', suggestion: 'docs/FIELDS.md shows what is available' },
      });
    }
    return field;
  };
  const sortField = findField(texts.sort?.field ?? DEFAULT_SORT.field, 'sort.field');
  if (sortField?.name === 'Index') {
    problems.push({ code: 'TYPE_MISMATCH', in: 'sort.field', message: 'Index holds a list of names, so nothing can be sorted by it.', position: 0, length: texts.sort!.field.length, expected: 'a field with one value', suggestion: 'Sort by Symbol instead' });
  }
  const columns = texts.columns?.map((text, i) => findField(text, `columns[${i}]`)?.name);

  if (!parsed.ok || !universe || problems.length > 0) return { ok: false, problems };
  const standard = ['Close', ...parsed.query.fields.map((use) => use.field.name), sortField!.name].filter((name) => !IN_EVERY_ROW.includes(name));
  return {
    ok: true,
    screen: { query: parsed.query, universe, columns: [...new Set(columns ? columns.map((name) => name!) : standard)], sort: { field: sortField!.name, direction: texts.sort?.direction ?? 'desc' }, unavailable },
  };
}

function unknownField(text: string, place: string, { fields }: Vocabulary): Problem {
  const closest = fields.closest(text);
  return { code: 'UNKNOWN_FIELD', in: place, message: `Unknown field "${text}".`, position: 0, length: text.length, expected: 'a field name', suggestion: closest.length > 0 ? `Did you mean ${either(closest)}?` : 'docs/FIELDS.md lists every field' };
}

function unknownUniverse(text: string, { values }: Vocabulary): Problem {
  const closest = universeIds.closest(text);
  const sector = /^sector:/i.test(text) ? values.Sector!.get(text.slice('sector:'.length))?.name : undefined;
  let suggestion = `Known are ${UNIVERSES.map(({ id }) => id).filter((id) => !id.startsWith('sector:')).join(', ')}, and sectors such as sector:Healthcare`;
  if (sector) suggestion = `No index stands for this sector. Use the condition Sector = ${sector} on another universe`;
  else if (closest.length > 0) suggestion = `Did you mean ${either(closest)}?`;
  return { code: 'UNKNOWN_UNIVERSE', in: 'universe', message: `Unknown universe "${text}".`, position: 0, length: text.length, expected: 'the id of a universe', suggestion };
}

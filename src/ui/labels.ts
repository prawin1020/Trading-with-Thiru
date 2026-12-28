import type { FieldInfo, FundamentalsInfo, ScreenAnswer, UniverseInfo } from '../api/types.ts';
import { fieldsIn, type Condition } from '../query/ast.ts';
import { formatCount } from './format.ts';

/**
 * "Healthcare" is two things: the 20 members of an index by which sectors are
 * ranked, and the label that 44 stocks of the Nifty 500 carry. So neither is
 * ever shown under that name alone.
 */
export const indexLabel = (index: string): string => `Index: ${index.replace(/ Index$/, '')}`;
export const sectorLabel = (sector: string): string => `Sector label: ${sector}`;

/** The index of one sector, as opposed to a broad one such as the Nifty 500. */
export const isSectorIndex = (universe: string): boolean => universe.startsWith('sector:');

/** Index: Nifty Healthcare (20) */
export function universeLabel({ id, name, stocks }: Pick<UniverseInfo, 'id' | 'name' | 'stocks'>): string {
  return `${isSectorIndex(id) ? indexLabel(name) : name} (${formatCount(stocks)})`;
}

/** A value of a text field, as the builder offers it. */
export function valueLabel(field: string, value: string): string {
  if (field === 'Sector') return sectorLabel(value);
  if (field === 'Index') return indexLabel(value);
  if (field === 'Industry') return `Industry label: ${value}`;
  return value;
}

/** What a label in docs/FIELDS.md means. */
const CAUTIONS: Record<string, string> = {
  snapshot: "A snapshot of the export's day, not a daily series",
  'period unknown': 'The export does not say which years or months it covers',
  'not verified': "Screener's definition is not verified",
};

/** All there is to know about a field, for a tooltip. */
export const hintOf = ({ meaning, formula, label, type, unit }: FieldInfo): string =>
  [meaning.replaceAll('`', ''), formula && `Formula: ${formula}`, label && CAUTIONS[label], type === 'number' && `Unit: ${unit}`].filter(Boolean).join('. ');

/** The name over a column. A snapshot must never pass for a daily figure, nor an unclear one for a clear one. */
export const columnTitle = ({ name, label }: Pick<FieldInfo, 'name' | 'label'>): string => (label === 'snapshot' || label === 'not verified' ? `${name} (${label})` : name);

/** Whether anything in an answer comes from the export of fundamentals. */
export function usesFundamentals({ columns, ast, sort }: Pick<ScreenAnswer, 'columns' | 'ast' | 'sort'>, fields: FieldInfo[]): boolean {
  const used = new Set([...columns, ...fieldsIn(ast), sort.field]);
  return fields.some(({ name, source }) => source === 'Fundamental' && used.has(name));
}

/** What made-up figures have to carry wherever they go. */
export const NOT_REAL = 'NOT REAL FUNDAMENTALS - DO NOT USE FOR DECISIONS';
export const isSynthetic = (fundamentals: FundamentalsInfo | null): boolean => fundamentals?.synthetic ?? false;

/** The sector labels that a query asks for, each once. */
export function sectorsIn(node: Condition): string[] {
  const inside = (condition: Condition): string[] => {
    if (condition.type === 'and' || condition.type === 'or') return condition.children.flatMap(inside);
    if (condition.type === 'not') return inside(condition.child);
    if (condition.type === 'between') return [];
    const [field, values] = condition.type === 'in' ? [condition.value, condition.list] : [condition.left, [condition.right]];
    return field.type === 'field' && field.name === 'Sector' ? values.flatMap((value) => (value.type === 'text' ? value.value : [])) : [];
  };
  return [...new Set(inside(node))];
}

/** Why the result is smaller than either filter alone would give, or undefined if only one is at work. */
export function intersectionNote(universe: UniverseInfo, query: Condition): string | undefined {
  const sectors = isSectorIndex(universe.id) ? sectorsIn(query) : [];
  if (sectors.length === 0) return undefined;
  return `Two filters apply at once. The universe keeps only members of ${universeLabel(universe)}, and the query also tests ${sectors.map(sectorLabel).join(', ')}. You get the stocks that pass both.`;
}

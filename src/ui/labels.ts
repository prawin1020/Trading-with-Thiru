import type { UniverseInfo } from '../api/types.ts';
import type { Condition } from '../query/ast.ts';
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

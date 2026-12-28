import { fieldsIn, type Value } from './ast.ts';
import { FIELDS, type FieldDefinition } from './fields.ts';
import { Names } from './names.ts';
import { parseQuery } from './parser.ts';

/** Reads the formulas of docs/FIELDS.md with the parser that reads queries. */
export function readFormulas(fields: readonly FieldDefinition[]): Map<string, Value> {
  // Without the other formulas, so that none can lead back to itself.
  const stored = new Names(fields.filter(({ formula }) => !formula).map((field) => ({ ...field, missing: null })));
  const readable = fields.flatMap(({ name, formula }) => (formula ? [{ name, formula }] : []));
  return new Map(readable.map(({ name, formula }) => {
    const result = parseQuery(`${formula} > 0`, { fields: stored, values: {} });
    if (result.ok && result.query.ast.type === 'compare') return [name, result.query.ast.left];
    throw new Error(`docs/FIELDS.md, ${name}: "${formula}" is not a formula of stored fields. ${result.ok ? '' : result.errors[0]!.message}`.trim());
  }));
}

const FORMULAS: ReadonlyMap<string, Value> = readFormulas(FIELDS);

/** How a field is worked out from others. Undefined for one that is stored. */
export const formulaOf = (name: string): Value | undefined => FORMULAS.get(name);

/** The stored fields behind a field: the parts of its formula, or just itself. */
export function partsOf(name: string): string[] {
  const formula = FORMULAS.get(name);
  return formula ? [...new Set(fieldsIn(formula))] : [name];
}

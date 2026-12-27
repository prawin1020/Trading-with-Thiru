/** What the parser makes of a query: plain data that can be stored as JSON. Raise the version when its shape changes. */
export type Query = { version: 1 } & Condition;

export type Condition =
  | { type: 'and'; children: Condition[] }
  | { type: 'or'; children: Condition[] }
  | { type: 'not'; child: Condition }
  | { type: 'compare'; operator: Comparator; left: Value; right: Value }
  /** Both bounds included. */
  | { type: 'between'; value: Value; low: Value; high: Value }
  | { type: 'in'; value: Value; list: Value[] };

export type Value =
  | { type: 'number'; value: number }
  | { type: 'text'; value: string }
  /** Under its name in docs/FIELDS.md, whichever alias was typed. */
  | { type: 'field'; name: string }
  | { type: 'negate'; value: Value }
  | { type: 'arithmetic'; operator: ArithmeticOperator; left: Value; right: Value };

/** The names of the fields in a tree, each once. */
export function fieldsIn(node: Condition | Value): string[] {
  if (node.type === 'field') return [node.name];
  const parts = Object.values(node).flatMap((part: unknown) => (typeof part === 'object' ? (part as Condition | Value | (Condition | Value)[]) : []));
  return [...new Set(parts.flatMap(fieldsIn))];
}

export const COMPARATORS = ['>', '<', '>=', '<=', '=', '!='] as const;
export type Comparator = (typeof COMPARATORS)[number];
export type ArithmeticOperator = '+' | '-' | '*' | '/';

/** Words with a meaning of their own, in any capitals. */
export const KEYWORDS = ['and', 'or', 'not', 'between', 'in'] as const;
export type Keyword = (typeof KEYWORDS)[number];

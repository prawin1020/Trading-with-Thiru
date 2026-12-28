import type { ArithmeticOperator, Comparator, Condition, Query, Value } from '../src/query/ast.ts';
import { Names } from '../src/query/names.ts';
import { parseQuery, type ParsedQuery, type Vocabulary } from '../src/query/parser.ts';
import { fieldsNow } from '../src/screen/fundamentals.ts';

const names = (...list: string[]) => new Names(list.map((name) => ({ name })));

/** The real fields before any import of fundamentals, and a few values of the kinds that the real lists contain. */
export const vocabulary: Vocabulary = {
  fields: new Names(fieldsNow(null)),
  values: {
    Symbol: names('RELIANCE', 'M&M', 'M&MFIN', 'BAJAJ-AUTO', '360ONE', 'HDFCBANK', 'HDFCLIFE'),
    'Company Name': new Names([{ name: "Divi's Laboratories Ltd.", aliases: ["Divi's Laboratories"] }, { name: 'E.I.D. Parry (India) Ltd.' }, { name: 'Transformers And Rectifiers (India) Ltd.' }]),
    Sector: new Names([{ name: 'Healthcare' }, { name: 'Pharma' }, { name: 'Oil & Gas' }, { name: 'Financials', aliases: ['Financial Services'] }, { name: 'Information Technology', aliases: ['IT'] }]),
    Industry: names('Automobile and Auto Components', 'Healthcare', 'Power'),
    Index: names('Nifty 50', 'Nifty 500', 'Nifty Financial Services 25/50', 'Nifty500 Healthcare'),
  },
};

export function parsed(text: string): ParsedQuery {
  const result = parseQuery(text, vocabulary);
  if (!result.ok) throw new Error(`${text}: ${result.errors[0]!.message}`);
  return result.query;
}

export function failure(text: string) {
  const result = parseQuery(text, vocabulary);
  if (result.ok) throw new Error(`${text} was accepted: ${result.query.canonical}`);
  return result.errors[0]!;
}

// Short ways to write a tree.
export const num = (value: number): Value => ({ type: 'number', value });
export const text = (value: string): Value => ({ type: 'text', value });
export const field = (name: string): Value => ({ type: 'field', name });
export const negate = (value: Value): Value => ({ type: 'negate', value });
export const calc = (left: Value, operator: ArithmeticOperator, right: Value): Value => ({ type: 'arithmetic', operator, left, right });
export const compare = (left: Value, operator: Comparator, right: Value): Condition => ({ type: 'compare', operator, left, right });
export const between = (value: Value, low: Value, high: Value): Condition => ({ type: 'between', value, low, high });
export const isIn = (value: Value, ...list: Value[]): Condition => ({ type: 'in', value, list });
export const not = (child: Condition): Condition => ({ type: 'not', child });
export const and = (...children: Condition[]): Condition => ({ type: 'and', children });
export const or = (...children: Condition[]): Condition => ({ type: 'or', children });

/** The same numbers from 0 to 1 in every run (mulberry32). */
export function randomNumbers(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Random trees, limited to the shapes that the parser itself produces. */
export function randomQueries(random: () => number, numberFields: string[]): () => Query {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const chance = (p: number) => random() < p;
  const some = <T>(make: () => T, least: number, most: number) => Array.from({ length: least + Math.floor(random() * (most - least + 1)) }, make);
  const literal = () => num(pick([0, 1, -5, 2.5, 100, 0.125, -0.01, 1e-7, 123456789, 50]));
  const value = (depth: number): Value => {
    if (depth === 0 || chance(0.5)) return chance(0.6) ? field(pick(numberFields)) : literal();
    if (chance(0.15)) {
      const inner = value(depth - 1);
      return inner.type === 'number' ? inner : negate(inner);
    }
    return calc(value(depth - 1), pick(['+', '-', '*', '/']), value(depth - 1));
  };
  const textCondition = (): Condition => {
    const name = pick(Object.keys(vocabulary.values));
    const known = () => text(pick(vocabulary.values[name]!.entries).name);
    return chance(0.5) ? compare(field(name), pick(['=', '!=']), known()) : isIn(field(name), ...some(known, 1, 3));
  };
  const single = (): Condition => {
    if (chance(0.2)) return textCondition();
    const left = field(pick(numberFields)); // At least one field, or the parser refuses the condition.
    if (chance(0.15)) return isIn(left, ...some(literal, 1, 3));
    if (chance(0.2)) return between(left, value(1), field(pick(numberFields)));
    return chance(0.5) ? compare(value(2), pick(['>', '<', '>=', '<=', '=', '!=']), left) : compare(left, pick(['>', '<', '>=', '<=', '=', '!=']), value(2));
  };
  const condition = (depth: number, parent?: 'and' | 'or'): Condition => {
    if (depth === 0 || chance(0.3)) return single();
    if (chance(0.2)) return not(condition(depth - 1));
    const type = parent === 'and' ? 'or' : parent === 'or' ? 'and' : pick(['and', 'or'] as const);
    return { type, children: some(() => condition(depth - 1, type), 2, 3) };
  };
  return () => ({ version: 1, ...condition(3) });
}

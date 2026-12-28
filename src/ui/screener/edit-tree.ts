import type { Comparator, Condition, Query, Value } from '../../query/ast.ts';
import { print, printValue } from '../../query/print.ts';

/**
 * The builder edits the tree of the query itself. There is no second form of a
 * query that could drift away from the text.
 */

/** What a new line begins with. It is complete, so the query stays valid while it is being built. */
export const newCondition = (): Condition => ({ type: 'compare', operator: '>', left: { type: 'field', name: 'RSI 14' }, right: { type: 'number', value: 50 } });
export const newGroup = (inside: 'and' | 'or'): Condition => ({ type: inside === 'and' ? 'or' : 'and', children: [newCondition(), newCondition()] });

/** Brings a tree into the shape the parser gives: no group of one, and no group directly inside one of its own kind. */
export function normal(node: Condition): Condition {
  if (node.type === 'not') return { type: 'not', child: normal(node.child) };
  if (node.type !== 'and' && node.type !== 'or') return node;
  const children = node.children.map(normal).flatMap((child) => (child.type === node.type ? child.children : [child]));
  return children.length === 1 ? children[0]! : { type: node.type, children };
}

export const textOf = (node: Condition): string => print({ version: 1, ...node }).text;
export const treeOf = (node: Condition): Query => ({ version: 1, ...node });

/** The group with one more line. A single condition becomes a group of two. */
export function withAdded(node: Condition | null, added: Condition, joint: 'and' | 'or' = 'and'): Condition {
  if (!node) return added;
  if (node.type === 'and' || node.type === 'or') return { ...node, children: [...node.children, added] };
  return { type: joint, children: [node, added] };
}

export type Operator = Comparator | 'BETWEEN' | 'NOT BETWEEN' | 'IN' | 'NOT IN';

/** A condition as one line of the builder: something on the left, an operator, and what follows it. */
export interface Line {
  left: Value;
  operator: Operator;
  /** One value, the two ends of a range, or the values of a list. */
  right: Value[];
}

/** Undefined for groups, and for a NOT that belongs in front of the line. */
export function lineOf(node: Condition): Line | undefined {
  const inner = node.type === 'not' ? node.child : node;
  const not = node.type === 'not' ? 'NOT ' : '';
  if (inner.type === 'between') return { left: inner.value, operator: `${not}BETWEEN` as Operator, right: [inner.low, inner.high] };
  if (inner.type === 'in') return { left: inner.value, operator: `${not}IN` as Operator, right: inner.list };
  if (inner.type === 'compare' && node.type !== 'not') return { left: inner.left, operator: inner.operator, right: [inner.right] };
  return undefined;
}

export function conditionOf({ left, operator, right }: Line): Condition {
  const [first, second] = right as [Value, Value];
  switch (operator) {
    case 'BETWEEN':
      return { type: 'between', value: left, low: first, high: second };
    case 'NOT BETWEEN':
      return { type: 'not', child: conditionOf({ left, operator: 'BETWEEN', right }) };
    case 'IN':
      return { type: 'in', value: left, list: right };
    case 'NOT IN':
      return { type: 'not', child: conditionOf({ left, operator: 'IN', right }) };
    default:
      return { type: 'compare', operator, left, right: first };
  }
}

/** The same line with another operator. What was entered on the right is kept as far as it fits. */
export function withOperator(line: Line, operator: Operator): Line {
  const [first, second = first] = line.right as [Value, Value?];
  const right = operator.endsWith('BETWEEN') ? [first, second!] : operator.endsWith('IN') ? line.right : [first];
  return { ...line, operator, right };
}

/** The same line for another field. Between a number and a text nothing can be kept. */
export function withField(line: Line, field: { name: string; type: 'number' | 'text'; values?: string[] }, wasText: boolean): Line {
  const left: Value = { type: 'field', name: field.name };
  if (field.type === 'number') return wasText ? { left, operator: '>', right: [{ type: 'number', value: 0 }] } : { ...line, left };
  return { left, operator: '=', right: [{ type: 'text', value: field.values?.[0] ?? '' }] };
}

export const valueText = (value: Value): string => printValue(value).text;

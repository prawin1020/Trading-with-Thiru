import { KEYWORDS, type Condition, type Query, type Value } from './ast.ts';

export interface Printed {
  text: string;
  /** How deep brackets, NOT and minus signs lie inside each other. The parser counts the same way. */
  depth: number;
}

/**
 * Writes a query out in its standard form, which parses to the same tree again.
 *
 * Aliases become proper names. Brackets show how AND and OR were understood,
 * even where the rules would not need them.
 */
export const print = (query: Query): Printed => printCondition(query);

function printCondition(node: Condition): Printed {
  switch (node.type) {
    case 'and':
    case 'or':
      return join(node.children.map((child) => (isGroup(child) ? bracketed(printCondition(child)) : printCondition(child))), node.type === 'and' ? ' AND ' : ' OR ');
    case 'not': {
      const { child } = node;
      if (child.type === 'between' || child.type === 'in') return printRange(child, ' NOT');
      return prefixed('NOT ', isGroup(child) ? bracketed(printCondition(child)) : printCondition(child));
    }
    case 'compare':
      return join([printValue(node.left), printValue(node.right)], ` ${node.operator} `);
    default:
      return printRange(node, '');
  }
}

function printRange(node: Extract<Condition, { type: 'between' | 'in' }>, not: '' | ' NOT'): Printed {
  if (node.type === 'between') return join([join([printValue(node.value), printValue(node.low)], `${not} BETWEEN `), printValue(node.high)], ' AND ');
  const list = join(node.list.map(printValue), ', ');
  return join([printValue(node.value), { ...list, text: `(${list.text})` }], `${not} IN `);
}

export function printValue(node: Value): Printed {
  switch (node.type) {
    case 'number':
      return node.value < 0 ? prefixed('-', leaf(decimal(-node.value))) : leaf(decimal(node.value));
    case 'text':
      return leaf(quoted(node.value));
    case 'field':
      return leaf(node.name);
    case 'negate':
      return prefixed('-', node.value.type === 'arithmetic' ? bracketed(printValue(node.value)) : printValue(node.value));
    case 'arithmetic': {
      // Operators of one rank are read from left to right, so only the right side needs brackets at the same rank.
      const rank = rankOf(node);
      const left = printValue(node.left);
      const right = printValue(node.right);
      return join([rankOf(node.left) < rank ? bracketed(left) : left, rankOf(node.right) <= rank ? bracketed(right) : right], ` ${node.operator} `);
    }
  }
}

const rankOf = (node: Value) => (node.type !== 'arithmetic' ? 3 : node.operator === '+' || node.operator === '-' ? 1 : 2);
const isGroup = (node: Condition) => node.type === 'and' || node.type === 'or';

const leaf = (text: string): Printed => ({ text, depth: 0 });
const prefixed = (prefix: string, inner: Printed): Printed => ({ text: prefix + inner.text, depth: inner.depth + 1 });
const bracketed = (inner: Printed): Printed => ({ text: `(${inner.text})`, depth: inner.depth + 1 });
const join = (parts: Printed[], separator: string): Printed => ({ text: parts.map((part) => part.text).join(separator), depth: Math.max(...parts.map((part) => part.depth)) });

/** In full, since the language has no 1e-7. */
const format = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 21 });
export const decimal = (value: number): string => format.format(value);

/** Only where a reader could take the text for something else. */
function quoted(text: string): string {
  const plain = /^[\p{L}\d&-]+(?: [\p{L}\d&-]+)*$/u.test(text) && !text.toLowerCase().split(' ').some((word) => (KEYWORDS as readonly string[]).includes(word));
  if (plain) return text;
  return text.includes('"') ? `'${text}'` : `"${text}"`;
}

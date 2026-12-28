import { COMPARATORS, KEYWORDS, type ArithmeticOperator, type Comparator, type Condition, type Keyword, type Query, type Value } from './ast.ts';
import { either, type QueryError, type QueryErrorCode } from './errors.ts';
import type { Field } from './fields.ts';
import { lex, type Token } from './lexer.ts';
import type { Names } from './names.ts';
import { decimal, print } from './print.ts';

export const LIMITS = { characters: 10_000, conditions: 50, depth: 10, operands: 500 };

/** Every name that a query can contain. */
export interface Vocabulary {
  fields: Names<Field>;
  /** The known values of each text field, by its name. */
  values: Readonly<Record<string, Names>>;
}

/** One place where a query mentions a field. */
export interface FieldUse {
  field: Field;
  position: number;
  length: number;
}

export interface ParsedQuery {
  ast: Query;
  /** The query in its standard form. It parses to the same tree. */
  canonical: string;
  fields: FieldUse[];
}

export type ParseResult = { ok: true; query: ParsedQuery } | { ok: false; errors: QueryError[] };

/**
 * Turns the text of a query into a tree, or says what is wrong with it.
 *
 *   or          = and { OR and }
 *   and         = not { AND not }
 *   not         = NOT not | comparison
 *   comparison  = sum [ comparator sum | [NOT] BETWEEN sum AND sum | [NOT] IN "(" sum { "," sum } ")" ]
 *   sum         = product { ("+" | "-") product }
 *   product     = unary { ("*" | "/") unary }
 *   unary       = ("-" | "+") unary | primary
 *   primary     = "(" or ")" | field | number ["%"]
 *
 * After a text field, known values take the place of the sums, and only =, !=
 * and IN are allowed. Fields that are not available yet are accepted here;
 * running the query is what they prevent.
 */
export function parseQuery(text: string, vocabulary: Vocabulary): ParseResult {
  try {
    return { ok: true, query: new Parser(text, vocabulary).parse() };
  } catch (error) {
    if (error instanceof ParseFailure) return { ok: false, errors: [error.details] };
    throw error;
  }
}

/** One error for each field in the query that has no data at the moment. */
export function unavailableFields(uses: FieldUse[]): QueryError[] {
  const first = new Map(uses.toReversed().map((use) => [use.field.name, use]));
  return uses.filter((use) => use.field.missing && first.get(use.field.name) === use).map(({ field, position, length }) => ({
    ...notAvailable(field),
    position,
    length,
    suggestion: `Leave out the condition on ${field.name} for now. ${field.missing!.help}`,
  }));
}

/** The refusal of a field without data, wherever a request names it. */
export const notAvailable = ({ name, missing }: Field) => ({
  code: 'FIELD_NOT_AVAILABLE' as const,
  message: `FIELD_NOT_AVAILABLE: ${name} (${missing!.reason})`,
  expected: 'a field that is available now',
  suggestion: missing!.help,
});

class ParseFailure extends Error {
  readonly details: QueryError;

  constructor(details: QueryError) {
    super(details.message);
    this.details = details;
  }
}

/** A piece of the query: from its first character up to, but not including, `end`. */
interface Span {
  start: number;
  end: number;
}
type Node = Span & ({ kind: 'condition'; node: Condition } | { kind: 'value'; node: Value });
type ValueNode = Extract<Node, { kind: 'value' }>;

const A_CONDITION = 'a condition';
const A_VALUE = 'a field or a number';
const A_COMPARISON = 'a comparison such as >, <, = or BETWEEN';

/** English that people write in place of an operator. */
const WORDS_FOR = new Map([['is', '='], ['equals', '='], ['above', '>'], ['greater', '>'], ['more', '>'], ['below', '<'], ['less', '<'], ['under', '<']]);

class Parser {
  private readonly text: string;
  private readonly vocabulary: Vocabulary;
  private readonly tokens: Token[];
  private next = 0;
  private depth = 0;
  private conditions = 0;
  private operands = 0;
  private readonly uses: FieldUse[] = [];
  /** The numbers written with a % sign. */
  private readonly percentages: (Span & { value: number })[] = [];

  constructor(text: string, vocabulary: Vocabulary) {
    this.text = text;
    this.vocabulary = vocabulary;
    if (text.length > LIMITS.characters) {
      throw new ParseFailure({
        code: 'LIMIT_EXCEEDED',
        message: `The query has ${text.length} characters, and at most ${LIMITS.characters} are allowed.`,
        position: LIMITS.characters,
        length: text.length - LIMITS.characters,
        expected: 'the end of the query',
        suggestion: 'Split it into several screens',
      });
    }
    this.tokens = lex(text);
  }

  parse(): ParsedQuery {
    if (this.peek().type === 'end') {
      this.fail('EMPTY_QUERY', { start: 0, end: this.text.length }, 'The query is empty.', A_CONDITION, 'Write one, such as Close > DMA 200 AND RSI between 50 and 70');
    }
    const node = this.condition(this.or());
    if (this.peek().type !== 'end') this.failAfterCondition('AND, OR or the end of the query');

    const ast: Query = { version: 1, ...node };
    const { text: canonical, depth } = print(ast);
    // Written out in full, a query can be longer and have more brackets. It must still be one that this parser accepts.
    if (depth > LIMITS.depth) this.failTooDeep({ start: 0, end: this.text.length });
    if (canonical.length > LIMITS.characters) {
      this.fail('LIMIT_EXCEEDED', { start: 0, end: this.text.length }, `Written out with full field names, the query has ${canonical.length} characters, and at most ${LIMITS.characters} are allowed.`, 'a shorter query', 'Split it into several screens');
    }
    return { ast, canonical, fields: this.uses };
  }

  // --- Conditions ---------------------------------------------------------------------------------------------------

  private or(): Node {
    return this.group('or', () => this.and());
  }

  /** Binds tighter than OR, because each part of an OR is a whole AND. */
  private and(): Node {
    return this.group('and', () => this.not());
  }

  private group(type: 'and' | 'or', part: () => Node): Node {
    const first = part();
    if (!this.isKeyword(type)) return first;
    const children = [this.condition(first)];
    let end = first.end;
    while (this.takeKeyword(type)) {
      const node = part();
      children.push(this.condition(node));
      end = node.end;
    }
    // (a AND b) AND c is the same as a AND b AND c.
    const flat = children.flatMap((child) => (child.type === type ? child.children : [child]));
    return { kind: 'condition', start: first.start, end, node: { type, children: flat } };
  }

  private not(): Node {
    const token = this.peek();
    if (!this.takeKeyword('not')) return this.comparison();
    const inner = this.nested(token, () => this.not());
    return { kind: 'condition', start: token.start, end: inner.end, node: { type: 'not', child: this.condition(inner) } };
  }

  private comparison(): Node {
    const left = this.sum(A_CONDITION);
    const field = left.kind === 'value' ? this.textField(left) : undefined;
    if (field) return this.textCondition(left, field);

    const operator = this.peek();
    if (this.isComparator(operator)) {
      this.next++;
      const right = this.numeric(this.sum(A_VALUE));
      return this.finish(left, right, { type: 'compare', operator: operator.text as Comparator, left: this.numeric(left).node, right: right.node });
    }

    const negated = this.isKeyword('not') && this.isKeyword(['between', 'in'], this.next + 1);
    if (negated) this.next++;
    const wrap = (node: Condition): Condition => (negated ? { type: 'not', child: node } : node);
    if (this.isKeyword('between')) {
      this.next++;
      const low = this.numeric(this.sum(A_VALUE));
      if (!this.takeKeyword('and')) this.fail('SYNTAX', this.peek(), 'BETWEEN needs two bounds with AND in between.', 'AND', 'Write it like BETWEEN 50 AND 70');
      const high = this.numeric(this.sum(A_VALUE));
      if (low.node.type === 'number' && high.node.type === 'number' && low.node.value > high.node.value) {
        const [a, b] = [this.source(low), this.source(high)];
        this.fail('INVALID_RANGE', { start: low.start, end: high.end }, `Nothing lies between ${a} and ${b}, because the lower bound comes first.`, 'the lower bound first', `Write BETWEEN ${b} AND ${a}`);
      }
      return this.finish(left, high, wrap({ type: 'between', value: this.numeric(left).node, low: low.node, high: high.node }));
    }
    if (this.isKeyword('in')) {
      this.next++;
      const list = this.list(() => this.numeric(this.sum(A_VALUE)));
      return this.finish(left, list, wrap({ type: 'in', value: this.numeric(left).node, list: list.nodes.map((item) => item.node) }));
    }
    return left; // A value, or a condition in brackets. Whoever asked for it knows which one fits.
  }

  /** The checks that need both sides of a comparison. */
  private finish(first: Span, last: Span, node: Condition): Node {
    const whole = { start: first.start, end: last.end };
    const uses = this.uses.filter((use) => use.position >= whole.start && use.position < whole.end);
    if (uses.length === 0) this.fail('TYPE_MISMATCH', whole, 'This compares only numbers, so it is the same for every stock.', 'a field on at least one side', 'Compare a field, such as Close > 100');
    for (const percentage of this.percentages.filter(({ start }) => start >= whole.start && start < whole.end)) {
      const other = uses.find((use) => use.field.unit !== '%')?.field;
      if (!other) continue;
      const share = decimal(percentage.value / 100);
      const plain = { x: share, '0-100': decimal(percentage.value) }[other.unit as string];
      const suggestion = plain ? `Write ${plain}, since the unit of ${other.name} is "${other.unit}"` : `Write a plain number, or a share of another field such as ${share} * Close`;
      this.fail('TYPE_MISMATCH', percentage, `${other.name} is not a percentage, so ${this.source(percentage)} cannot be compared with it.`, 'a number without %', suggestion);
    }
    this.countCondition(whole);
    return { kind: 'condition', ...whole, node };
  }

  private countCondition(span: Span): void {
    if (++this.conditions > LIMITS.conditions) {
      this.fail('LIMIT_EXCEEDED', span, `The query has more than ${LIMITS.conditions} conditions.`, `at most ${LIMITS.conditions} conditions`, 'Split it into several screens, or join values with IN (a, b, c)');
    }
  }

  // --- Text fields: Sector, Industry, Symbol, Company Name, Index, Credit rating ---------------------------------------

  private textCondition(left: Node, field: Field): Node {
    const negated = this.isKeyword('not') && this.isKeyword('in', this.next + 1);
    if (negated) this.next++;
    const operator = this.peek();
    const value: Value = { type: 'field', name: field.name };
    if (this.takeKeyword('in')) {
      const list = this.list(() => this.textValue(field));
      const node: Condition = { type: 'in', value, list: list.nodes.map((item) => item.node) };
      this.countCondition({ start: left.start, end: list.end });
      return { kind: 'condition', start: left.start, end: list.end, node: negated ? { type: 'not', child: node } : node };
    }
    if (operator.type === 'symbol' && (operator.text === '=' || operator.text === '!=')) {
      this.next++;
      const right = this.textValue(field);
      this.countCondition({ start: left.start, end: right.end });
      return { kind: 'condition', start: left.start, end: right.end, node: { type: 'compare', operator: operator.text, left: value, right: right.node } };
    }
    const allowed = '=, !=, IN or NOT IN';
    const known = this.exampleOf(field);
    if (this.isComparator(operator) || this.isKeyword('between') || '+-*/'.includes(operator.text || ' ')) {
      this.fail('TYPE_MISMATCH', operator, `${field.name} is text, so ${operator.text.toUpperCase()} does not work with it.`, allowed, `Write ${field.name} = ${known}`);
    }
    this.fail('SYNTAX', operator, `${field.name} needs something to compare it with.`, allowed, `Write ${field.name} = ${known}`);
  }

  private textValue(field: Field): ValueNode {
    const first = this.peek();
    const names = this.vocabulary.values[field.name];
    const quoted = first.type === 'text';
    const found = quoted ? undefined : names?.at(this.tokens, this.next);
    // What was typed: up to the next AND, OR, comma or bracket.
    let end = this.next;
    if (quoted) end++;
    else while (this.isPartOfText(this.tokens[end]!)) end++;
    end = Math.max(end, found?.end ?? 0);
    if (end === this.next) this.failMissing(`a value of ${field.name}`);

    const span = { start: first.start, end: this.tokens[end - 1]!.end };
    const typed = quoted ? first.text : this.source(span);
    const entry = found?.end === end ? found.entry : names?.get(typed);
    // Without data nobody can say what is a wrong value, so the query waits with whatever was typed.
    if (!entry && names && !field.missing) {
      const closest = names.closest(typed);
      const suggestion = closest.length > 0 ? `Did you mean ${either(closest)}?` : names.entries.length <= 30 ? `Known are ${names.entries.map(({ name }) => name).join(', ')}` : "The database holds only the stocks of NSE's index lists";
      this.fail('UNKNOWN_VALUE', span, `Unknown ${field.name} "${typed}".`, `a value of ${field.name}`, suggestion);
    }
    this.next = end;
    this.countOperand(span);
    return { kind: 'value', ...span, node: { type: 'text', value: entry?.name ?? typed } };
  }

  /** A value to show how a condition on this text field looks. Only a credit rating can have none yet. */
  private exampleOf(field: Field): string {
    return this.vocabulary.values[field.name]?.entries[0]?.name ?? 'AAA';
  }

  private isPartOfText(token: Token): boolean {
    if (token.type === 'word') return !isReserved(token);
    return token.type === 'number' || (token.type === 'symbol' && !this.isComparator(token) && !['(', ')', ','].includes(token.text));
  }

  // --- Values ----------------------------------------------------------------------------------------------------------

  private sum(expected: string): Node {
    return this.arithmetic(['+', '-'], () => this.product(expected), () => this.product(A_VALUE));
  }

  private product(expected: string): Node {
    return this.arithmetic(['*', '/'], () => this.unary(expected), () => this.unary(A_VALUE));
  }

  /** From left to right: a - b - c is (a - b) - c. */
  private arithmetic(operators: ArithmeticOperator[], first: () => Node, following: () => Node): Node {
    let left = first();
    for (let operator = this.peek(); operator.type === 'symbol' && (operators as string[]).includes(operator.text); operator = this.peek()) {
      if (left.kind === 'value' && this.textField(left)) return left; // The caller explains why text cannot be calculated with.
      this.next++;
      const right = this.numeric(following());
      const span = { start: left.start, end: right.end };
      const percentage = this.percentages.find(({ start }) => start >= span.start && start < span.end);
      if (percentage && operators.includes('*')) {
        const share = decimal(percentage.value / 100);
        this.fail('TYPE_MISMATCH', percentage, `${this.source(percentage)} cannot be multiplied or divided, since it stands for ${decimal(percentage.value)} and not for ${share}.`, 'a number without %', `Write ${share} for ${this.source(percentage)} of something`);
      }
      left = { kind: 'value', ...span, node: { type: 'arithmetic', operator: operator.text as ArithmeticOperator, left: this.numeric(left).node, right: right.node } };
    }
    return left;
  }

  private unary(expected: string): Node {
    const token = this.peek();
    if (this.takeSymbol('+')) return this.nested(token, () => this.unary(A_VALUE));
    if (!this.takeSymbol('-')) return this.primary(expected);
    const inner = this.numeric(this.nested(token, () => this.unary(A_VALUE)));
    const node: Value = inner.node.type === 'number' ? { type: 'number', value: 0 - inner.node.value } : { type: 'negate', value: inner.node };
    const percentage = this.percentages.find(({ start, end }) => start === inner.start && end === inner.end);
    if (percentage) Object.assign(percentage, { start: token.start, value: 0 - percentage.value });
    return { kind: 'value', start: token.start, end: inner.end, node };
  }

  private primary(expected: string): Node {
    const token = this.peek();
    if (this.takeSymbol('(')) {
      const inner = this.nested(token, () => this.or());
      const closing = this.peek();
      if (!this.takeSymbol(')')) {
        if (closing.type === 'end') this.fail('SYNTAX', closing, `The bracket opened at position ${token.start} is never closed.`, ')', 'Add a ) where the group ends');
        if (inner.kind === 'value') this.failAfterValue(inner, `) or ${A_COMPARISON}`);
        this.failAfterCondition('AND, OR or )');
      }
      return { ...inner, start: token.start, end: closing.end };
    }
    return this.field() ?? this.number() ?? this.failMissing(expected);
  }

  private field(): Node | undefined {
    const first = this.peek();
    const found = this.vocabulary.fields.at(this.tokens, this.next);
    const startsName = first.type === 'word' && !isReserved(first);
    if (!found && !startsName && !this.startsPercentName()) return undefined;

    // A name goes on as long as words and numbers follow. "Price to earnings" must not be read as the field Price.
    let end = this.next + 1;
    while (isNamePart(this.tokens[end]!)) end++;
    if (!found || found.end < end) this.failUnknownField(found, end);
    this.next = found.end;
    const span = { start: first.start, end: this.tokens[found.end - 1]!.end };
    this.uses.push({ field: found.entry, position: span.start, length: span.end - span.start });
    this.countOperand(span);
    return { kind: 'value', ...span, node: { type: 'field', name: found.entry.name } };
  }

  /** The % that begins "% from 52w High". */
  private startsPercentName(): boolean {
    return this.peek().text === '%' && isNamePart(this.tokens[this.next + 1]!);
  }

  private failUnknownField(found: { entry: Field; end: number } | undefined, end: number): never {
    const { fields, values } = this.vocabulary;
    const span = { start: this.peek().start, end: this.tokens[end - 1]!.end };
    if (found) {
      const rest = { start: this.tokens[found.end]!.start, end: span.end };
      const isWhole = (end - found.end === 1 && this.tokens[found.end]!.type === 'number') || fields.at(this.tokens, found.end)?.end === end;
      if (isWhole) this.fail('SYNTAX', rest, `An operator is missing between ${found.entry.name} and ${this.source(rest)}.`, A_COMPARISON, `Write ${found.entry.name} > ${this.source(rest)}`);
    }
    const typed = this.source(span);
    const closest = this.definesRatio(end) ? [] : fields.closest(typed);
    const isValueOf = Object.keys(values).find((name) => values[name]!.get(typed));
    let suggestion = 'docs/FIELDS.md lists every field';
    if (this.definesRatio(end)) suggestion = 'Write the formula itself, such as 100 / Price to Earning > 5. To give a ratio a name, add it to docs/FIELDS.md';
    else if (closest.length > 0) suggestion = `Did you mean ${either(closest)}?`;
    else if (isValueOf) suggestion = `Did you mean ${isValueOf} = ${values[isValueOf]!.get(typed)!.name}?`;
    this.fail('UNKNOWN_FIELD', span, `Unknown field "${typed}".`, 'a field name', suggestion);
  }

  /** Whether a formula follows, as in "Earnings Yield = 100 / Price to Earning". */
  private definesRatio(index: number): boolean {
    const rest = this.tokens.slice(index + 1);
    const formula = rest.slice(0, rest.findIndex((token) => token.type === 'end' || isReserved(token)));
    return this.tokens[index]!.text === '=' && formula.some((token) => token.type === 'symbol' && ['+', '-', '*', '/'].includes(token.text));
  }

  private number(): Node | undefined {
    const token = this.peek();
    if (token.type !== 'number') return undefined;
    this.next++;
    const value = Number(token.text);
    if (!Number.isFinite(value)) this.fail('LIMIT_EXCEEDED', token, 'This number is too large.', 'a smaller number', 'Use a number that a stock can reach');
    const percent = this.peek();
    const hasPercent = this.takeSymbol('%');
    const span = { start: token.start, end: hasPercent ? percent.end : token.end };
    if (hasPercent) this.percentages.push({ ...span, value });
    this.countOperand(span);
    return { kind: 'value', ...span, node: { type: 'number', value } };
  }

  private countOperand(span: Span): void {
    if (++this.operands > LIMITS.operands) {
      this.fail('LIMIT_EXCEEDED', span, `The query has more than ${LIMITS.operands} fields, numbers and texts.`, `at most ${LIMITS.operands} of them`, 'Split it into several screens');
    }
  }

  // --- Helpers -----------------------------------------------------------------------------------------------------------

  /** The values in brackets after IN. */
  private list<T extends Span>(item: () => T): Span & { nodes: T[] } {
    const opening = this.peek();
    if (!this.takeSymbol('(')) this.fail('SYNTAX', opening, 'IN needs its values in brackets.', '(', 'Write it like IN (a, b, c)');
    const nodes = [item()];
    while (this.takeSymbol(',')) nodes.push(item());
    const closing = this.peek();
    if (!this.takeSymbol(')')) {
      if (closing.type === 'end') this.fail('SYNTAX', closing, `The bracket opened at position ${opening.start} is never closed.`, ', or )', 'Add a ) after the last value');
      this.fail('SYNTAX', closing, `The list goes on with "${closing.text}" where a comma or its end should be.`, ', or )', 'Separate the values with commas: IN (a, b, c)');
    }
    return { start: opening.start, end: closing.end, nodes };
  }

  private nested<T>(token: Token, inner: () => T): T {
    if (++this.depth > LIMITS.depth) this.failTooDeep(token);
    const result = inner();
    this.depth--;
    return result;
  }

  private peek(): Token {
    return this.tokens[this.next]!;
  }

  private isKeyword(keyword: Keyword | Keyword[], index = this.next): boolean {
    const token = this.tokens[index];
    return token?.type === 'word' && [keyword].flat().includes(token.text.toLowerCase() as Keyword);
  }

  private takeKeyword(keyword: Keyword): boolean {
    const matches = this.isKeyword(keyword);
    if (matches) this.next++;
    return matches;
  }

  private takeSymbol(symbol: string): boolean {
    const token = this.peek();
    const matches = token.type === 'symbol' && token.text === symbol;
    if (matches) this.next++;
    return matches;
  }

  private isComparator(token: Token): boolean {
    return token.type === 'symbol' && (COMPARATORS as readonly string[]).includes(token.text);
  }

  /** The query as typed, between two places. */
  private source({ start, end }: Span): string {
    return this.text.slice(start, end);
  }

  private textField(node: ValueNode): Field | undefined {
    const field = node.node.type === 'field' ? this.vocabulary.fields.get(node.node.name) : undefined;
    return field?.unit === 'text' ? field : undefined;
  }

  private condition(node: Node): Condition {
    if (node.kind === 'condition') return node.node;
    return this.failAfterValue(node, A_COMPARISON);
  }

  private numeric(node: Node): ValueNode {
    if (node.kind === 'condition') this.fail('TYPE_MISMATCH', node, `"${this.source(node)}" is a condition, not a number.`, A_VALUE, 'Join conditions with AND or OR');
    const field = this.textField(node);
    if (field) this.fail('TYPE_MISMATCH', node, `${field.name} is text, not a number.`, 'a number, or a field that holds one', `Compare it on its own, like ${field.name} = ${this.exampleOf(field)}`);
    return node;
  }

  // --- Failures ------------------------------------------------------------------------------------------------------------

  private fail(code: QueryErrorCode, { start, end }: Span, message: string, expected: string, suggestion: string): never {
    throw new ParseFailure({ code, message, position: start, length: end - start, expected, suggestion });
  }

  private failTooDeep(span: Span): never {
    this.fail('LIMIT_EXCEEDED', span, `Brackets, NOT and minus signs lie more than ${LIMITS.depth} levels inside each other.`, `at most ${LIMITS.depth} levels`, 'Leave out brackets that change nothing, or split the query into several screens');
  }

  /** Something should begin here and does not. */
  private failMissing(expected: string): never {
    const token = this.peek();
    const before = this.tokens[this.next - 1];
    const what = `${expected[0]!.toUpperCase()}${expected.slice(1)}`;
    if (token.type === 'text') this.fail('SYNTAX', token, `A text in quotes only fits after a text field such as Sector.`, expected, 'Write field names and numbers without quotes');
    if (token.type === 'symbol' && !['(', ')', ',', '*', '/', '+', '%'].includes(token.text) && !this.isComparator(token)) this.failSymbol(token, expected);
    const place = [before && `after ${before.text.toUpperCase()}`, token.type !== 'end' && `before ${token.text.toUpperCase()}`].filter(Boolean).join(' and ');
    this.fail('SYNTAX', token, `${what} is missing ${place}.`, expected, `Add it, or remove the ${(before ?? token).text.toUpperCase()}`);
  }

  /** A field or number stands alone, or is followed by something that is no operator. */
  private failAfterValue(node: Span, expected: string): never {
    const token = this.tokens.find(({ start }) => start >= node.end)!;
    const operator = WORDS_FOR.get(this.tokens[this.tokens.indexOf(token) + 1]?.text.toLowerCase() ?? '') ?? WORDS_FOR.get(token.text.toLowerCase());
    const value = this.source(node);
    if (operator && WORDS_FOR.has(token.text.toLowerCase())) this.fail('SYNTAX', token, `"${token.text}" is not an operator.`, expected, `Write ${operator} instead, as in ${value} ${operator} 100`);
    if (token.text.toLowerCase() === 'not') this.fail('SYNTAX', token, 'NOT cannot stand here.', expected, `Put it before the condition, as in NOT ${value} > 100`);
    if (token.type === 'symbol' && !['(', ')', ',', '%'].includes(token.text)) this.failSymbol(token, expected);
    if (token.type === 'symbol' && token.text === ',') this.fail('SYNTAX', token, 'A comma only separates the values after IN.', expected, 'Write numbers without commas: 1000 instead of 1,000');
    if (token.type === 'number' || (token.type === 'word' && !isReserved(token))) this.fail('SYNTAX', token, `"${token.text}" cannot follow ${value} directly.`, expected, 'Put an operator in between. Write numbers without a unit: 500 instead of 500 cr');
    this.fail('SYNTAX', token, `${value} is not compared with anything.`, expected, `Write a condition, such as ${/^[-\d.]/.test(value) ? 'Close' : value} > 100`);
  }

  /** A complete condition is followed by something other than AND or OR. */
  private failAfterCondition(expected: string): never {
    const token = this.peek();
    const before = this.tokens[this.next - 1]!;
    if (this.isComparator(token)) this.fail('SYNTAX', token, 'A comparison has two sides, and this would be a third.', expected, 'For a range write RSI 14 BETWEEN 50 AND 70. Otherwise join two conditions with AND');
    if (token.text === ')') this.fail('SYNTAX', token, 'This bracket closes nothing.', expected, 'Remove it, or add the ( that belongs to it');
    if (token.text === ',' && before.type === 'number') this.fail('SYNTAX', token, 'A comma only separates the values after IN.', expected, 'Write numbers without commas: 1000 instead of 1,000');
    if (token.type === 'symbol' && !['(', ','].includes(token.text)) this.failSymbol(token, expected);
    const unit = before.type === 'number' && token.type === 'word' && !isReserved(token) && !this.vocabulary.fields.at(this.tokens, this.next);
    this.fail('SYNTAX', token, `"${token.text}" cannot follow a complete condition.`, expected, unit ? `Write the number without "${token.text}". docs/FIELDS.md shows the unit of each field` : 'Join two conditions with AND or OR');
  }

  private failSymbol(token: Token, expected: string): never {
    if (['&&', '&'].includes(token.text)) this.fail('SYNTAX', token, `"${token.text}" is not an operator.`, expected, 'Write AND');
    if (['||', '|'].includes(token.text)) this.fail('SYNTAX', token, `"${token.text}" is not an operator.`, expected, 'Write OR');
    if (token.text === '!') this.fail('SYNTAX', token, '"!" is not an operator.', expected, 'Write NOT, or != for "not equal"');
    if (/["'“‘]/.test(token.text)) this.fail('SYNTAX', { start: token.start, end: this.text.length }, 'The quote opened here is never closed.', 'a closing quote', 'Close the quote, or leave quotes out');
    this.fail('SYNTAX', token, `"${token.text}" cannot stand here.`, expected, 'Remove it');
  }
}

const isReserved = (token: Token) => token.type === 'word' && (KEYWORDS as readonly string[]).includes(token.text.toLowerCase());
const isNamePart = (token: Token) => token.type === 'number' || (token.type === 'word' && !isReserved(token) && !WORDS_FOR.has(token.text.toLowerCase()));

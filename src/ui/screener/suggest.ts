import type { FieldInfo } from '../../api/types.ts';
import { KEYWORDS } from '../../query/ast.ts';
import { lex, type Token } from '../../query/lexer.ts';
import { keyOf, Names } from '../../query/names.ts';
import { valueLabel } from '../labels.ts';
import { valueText } from './edit-tree.ts';

/** Something that the letters before the cursor could become. */
export interface Suggestion {
  /** What takes their place. */
  text: string;
  label: string;
  /** The unit of a field. */
  unit?: string;
  /** The other name that fits the letters, if the field's own does not. */
  alias?: string;
  /** Why it cannot be chosen, in the words of the API. */
  unavailable?: string;
}

export interface Suggestions {
  /** The letters: from here up to the cursor. */
  start: number;
  /** They are a full name already. Then Enter should do what it always does, and not take the first suggestion. */
  isComplete: boolean;
  /** Not too many to be seen at once. */
  items: Suggestion[];
  /** How many more there are. */
  more: number;
}

const MOST = 10;

/** What could be meant at the cursor: a field, or after `Sector =` one of its values. Undefined if there is nothing to add. */
export function suggestAt(text: string, cursor: number, fields: FieldInfo[]): Suggestions | undefined {
  if (/[\p{L}\d]/u.test(text[cursor] ?? '')) return undefined; // Inside a word.
  const tokens = lex(text.slice(0, cursor));
  const typedFrom = (index: number) => keyOf(text.slice(tokens[index]!.start, cursor));

  const place = placeOfValue(tokens, new Names(fields));
  if (place) {
    const { name, values = [] } = place.field;
    const typed = typedFrom(place.index);
    const items = matching(typed, values, (value) => [value]).map((value) => ({ text: valueText({ type: 'text', value }), label: valueLabel(name, value) }));
    return unlessDone({ start: tokens[place.index]!.start, isComplete: values.some((value) => keyOf(value) === typed), items }, typed, values);
  }

  // The longest run of words that begins a name, so that "Avg Vol" is not read as "Vol".
  for (let index = startOfName(tokens); index < tokens.length - 1; index++) {
    const typed = typedFrom(index);
    if (typed !== '%' && !/\p{L}.|.\p{L}/u.test(typed)) continue; // A number of its own, or a single letter.
    const found = matching(typed, fields, ({ name, aliases }) => [name, ...aliases]);
    if (found.length === 0) continue;
    const isComplete = fields.some(({ name, aliases }) => [name, ...aliases].some((spelling) => keyOf(spelling) === typed));
    if (isComplete && /\s$/.test(text.slice(0, cursor))) return undefined; // The name is written, and something else follows.
    const items = found.map(({ name, aliases, unit, unavailable_because }): Suggestion => {
      const fits = (spelling: string) => matching(typed, [spelling], () => [spelling]).length > 0;
      const alias = fits(name) ? undefined : aliases.find(fits);
      return { text: name, label: name, unit, ...(alias && { alias }), ...(unavailable_because && { unavailable: unavailable_because }) };
    });
    // Those that can be chosen come first.
    return unlessDone({ start: tokens[index]!.start, isComplete, items: [...items.filter((item) => !item.unavailable), ...items.filter((item) => item.unavailable)] }, typed, found.map(({ name }) => name));
  }
  return undefined;
}

/** Nothing is left to add if the only suggestion is what stands there already. */
function unlessDone({ items, ...found }: Omit<Suggestions, 'more'>, typed: string, names: string[]): Suggestions | undefined {
  if (items.length === 0 || (items.length === 1 && found.isComplete && names.some((name) => keyOf(name) === typed))) return undefined;
  return { ...found, items: items.slice(0, MOST), more: Math.max(0, items.length - MOST) };
}

/** Names that begin with the letters, then those in which a later word does. */
function matching<T>(typed: string, all: T[], spellings: (one: T) => string[]): T[] {
  const begins = (from: number) => (one: T) => spellings(one).some((spelling) => spelling.split(' ').some((_, i, words) => (from === 0 ? i === 0 : i > 0) && keyOf(words.slice(i).join(' ')).startsWith(typed)));
  const first = all.filter(begins(0));
  return [...first, ...all.filter((one) => !first.includes(one) && begins(1)(one))];
}

const isKeyword = (token: Token) => token.type === 'word' && (KEYWORDS as readonly string[]).includes(token.text.toLowerCase());
const isSymbol = (token: Token | undefined, ...symbols: string[]) => token?.type === 'symbol' && symbols.includes(token.text);

/** Where the words before the cursor begin. A % belongs to them unless it stands behind a number, as in "-5%". */
function startOfName(tokens: Token[]): number {
  let index = tokens.length - 1;
  while (index > 0 && (tokens[index - 1]!.type === 'number' || (tokens[index - 1]!.type === 'word' && !isKeyword(tokens[index - 1]!)))) index--;
  return isSymbol(tokens[index - 1], '%') && tokens[index - 2]?.type !== 'number' ? index - 1 : index;
}

/** The text field whose value is being typed, and the token with which that value begins. Values stand only after =, != and IN. */
function placeOfValue(tokens: Token[], names: Names<FieldInfo>): { field: FieldInfo; index: number } | undefined {
  let index = tokens.length - 1;
  while (index > 0 && !isKeyword(tokens[index - 1]!) && !isSymbol(tokens[index - 1], '=', '!=', '>', '<', '>=', '<=', '(', ')', ',')) index--;
  let end = index - 1;
  if (isSymbol(tokens[end], '(', ',')) {
    while (end >= 0 && !isSymbol(tokens[end], '(', ')')) end--; // Back over the values before it.
    if (!isSymbol(tokens[end], '(') || tokens[end - 1]?.text.toLowerCase() !== 'in') return undefined;
    end -= tokens[end - 2]?.text.toLowerCase() === 'not' ? 2 : 1;
  } else if (!isSymbol(tokens[end], '=', '!=')) return undefined;
  for (let start = end - 1; start >= Math.max(0, end - 3); start--) {
    const found = names.at(tokens, start);
    if (found?.end === end && found.entry.type === 'text') return { field: found.entry, index };
  }
  return undefined;
}

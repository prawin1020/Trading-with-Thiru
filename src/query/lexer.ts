export interface Token {
  /** A symbol is an operator, a bracket or any other single character. `end` closes every list. */
  type: 'word' | 'number' | 'text' | 'symbol' | 'end';
  /** As typed. For a quoted text what is inside the quotes, and for an operator its usual spelling. */
  text: string;
  /** Characters from the start of the query. */
  start: number;
  end: number;
}

/** Other ways to write an operator, such as the ones word processors put in its place. */
const OPERATORS: Record<string, string> = { '==': '=', '<>': '!=', '≠': '!=', '≥': '>=', '≤': '<=', '−': '-', '–': '-' };

/**
 * One token from where the last one ended. Letters and digits are separate, so
 * that "DMA200" is the same as "DMA 200". An apostrophe inside a word, as in
 * "Divi's", does not open a quoted text.
 */
const TOKEN =
  /(?<number>\d+(?:\.\d+)?|\.\d+)|(?<word>[\p{L}\p{M}_]+)|(?<text>"[^"]*"|“[^”]*”|(?<![\p{L}\d])'[^']*'|(?<![\p{L}\d])‘[^’]*’)|(?<symbol>>=|<=|!=|<>|==|&&|\|\||.)/suy;

export function lex(query: string): Token[] {
  const tokens: Token[] = [];
  let position = 0;
  while (position < query.length) {
    if (/\s/.test(query[position]!)) {
      position++;
      continue;
    }
    TOKEN.lastIndex = position;
    const match = TOKEN.exec(query)!; // Every character is at least a symbol.
    const { number, word, text, symbol } = match.groups!;
    const start = position;
    position += match[0].length;
    if (number !== undefined) tokens.push({ type: 'number', text: number, start, end: position });
    else if (word !== undefined) tokens.push({ type: 'word', text: word, start, end: position });
    else if (text !== undefined) tokens.push({ type: 'text', text: text.slice(1, -1), start, end: position });
    else tokens.push({ type: 'symbol', text: OPERATORS[symbol!] ?? symbol!, start, end: position });
  }
  return [...tokens, { type: 'end', text: '', start: query.length, end: query.length }];
}

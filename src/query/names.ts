import type { Token } from './lexer.ts';

/** Two spellings with the same key are the same name: "DMA 200" and "dma200", "Oil & Gas" and "oil and gas". */
export const keyOf = (text: string): string => text.toLowerCase().replaceAll('&', 'and').replaceAll('’', "'").replace(/\s+/g, '');

interface Named {
  name: string;
  aliases?: readonly string[];
}

/** The names that a query can use in one place, such as all fields or all sectors. */
export class Names<T extends Named = Named> {
  readonly entries: readonly T[];
  private readonly byKey: Map<string, T>;
  private readonly longestKey: number;

  constructor(entries: Iterable<T>) {
    this.entries = [...entries];
    this.byKey = new Map(this.entries.flatMap((entry) => spellings(entry).map((spelling) => [keyOf(spelling), entry])));
    this.longestKey = Math.max(0, ...[...this.byKey.keys()].map((key) => key.length));
  }

  get(text: string): T | undefined {
    return this.byKey.get(keyOf(text));
  }

  /** The longest name that begins at a token: "DMA 200" rather than "DMA", and "Food and Drink" in spite of the "and". */
  at(tokens: readonly Token[], start: number): { entry: T; end: number } | undefined {
    let found;
    let key = '';
    for (let i = start; key.length <= this.longestKey; i++) {
      const token = tokens[i]!;
      if (token.type === 'end' || token.type === 'text') break;
      key += keyOf(token.text);
      const entry = this.byKey.get(key);
      if (entry) found = { entry, end: i + 1 };
    }
    return found;
  }

  /** What a misspelt name was probably meant to be, best first. Often nothing. */
  closest(text: string): string[] {
    if (text.length > 100) return []; // Comparing it with every name would take long, and no name is like that.
    const ranked = this.entries
      .map((entry) => ({ name: entry.name, likeness: Math.max(...spellings(entry).map((spelling) => likeness(text, spelling))) }))
      .filter((candidate) => candidate.likeness >= 0.6)
      .sort((a, b) => b.likeness - a.likeness);
    return ranked.filter((candidate) => candidate.likeness > ranked[0]!.likeness - 0.1).slice(0, 4).map((candidate) => candidate.name);
  }
}

const spellings = ({ name, aliases = [] }: Named) => [name, ...aliases];

/** From 0 to 1. Forgives typing errors, words in another order, and a name of which only a part was typed. */
function likeness(typed: string, name: string): number {
  const [a, b] = [keyOf(typed), keyOf(name)];
  const byLetters = (x: string, y: string) => 1 - editDistance(x, y) / Math.max(x.length, y.length);
  const part = a.length >= 3 && b.includes(a) ? 0.6 + (0.4 * a.length) / b.length : 0;
  return Math.max(byLetters(a, b), 0.95 * byLetters(sortedWords(typed), sortedWords(name)), part);
}

const sortedWords = (text: string) => (text.toLowerCase().match(/\p{L}+|\d+|%/gu) ?? []).sort().join('');

/** How many letters to insert, delete, replace or swap with their neighbour to get from one text to the other. */
function editDistance(a: string, b: string): number {
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const replaced = last[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? beforeLast[j - 2]! + 1 : Infinity;
      row.push(Math.min(last[j]! + 1, row[j - 1]! + 1, replaced, swapped));
    }
    [beforeLast, last] = [last, row];
  }
  return last[b.length]!;
}

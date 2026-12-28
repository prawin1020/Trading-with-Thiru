/**
 * Finds the company behind a shortened name such as "Kotak Mah. Bank".
 *
 * The words are compared one by one and in order. Each has to be the beginning
 * of the full word, or have its letters in order, like "Inds" for "Industries".
 */
export interface Company {
  symbol: string;
  name: string;
}

export interface Likeness extends Company {
  /** From 0 to 1, where 1 is the same name. */
  likeness: number;
}

/** From here on a name counts as found, if no other company comes close. Below it nothing is ever taken for granted. */
export const SURE_FROM = 0.85;
const CLOSE = 0.05;
/** Companies less alike than this are not even worth a proposal. */
const WORTH_A_LOOK = 0.5;

/** They stand in some spellings of a name and not in others, so they tell nothing. */
const FILLERS = ['ltd', 'limited', 'the', 'and', 'of', 'co', 'company'];

function wordsOf(name: string): string[] {
  const spaced = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  // Single letters in a row belong together: "O N G C" and "L&T".
  const words = spaced.replace(/\b[a-z]( [a-z]\b)+/g, (letters) => letters.replaceAll(' ', '')).split(' ').filter((word) => !FILLERS.includes(word));
  // "Railtel Corpn. O" was cut off within "of".
  return words.length > 1 && FILLERS.some((filler) => filler.startsWith(words.at(-1)!)) ? words.slice(0, -1) : words;
}

/** The companies that a name can mean, best first. */
export function companiesLike(name: string, companies: readonly Company[]): Likeness[] {
  const short = wordsOf(name);
  if (short.length === 0 || short[0] === '') return [];
  return companies
    .map((company) => ({ ...company, likeness: likenessOf(short, company) }))
    .filter(({ likeness }) => likeness >= WORTH_A_LOOK)
    .sort((a, b) => b.likeness - a.likeness || (a.symbol < b.symbol ? -1 : 1));
}

/** The one company that a name must mean, or undefined if that is not certain. */
export function companyNamed(ranked: Likeness[]): Likeness | undefined {
  const [best, second] = ranked;
  if (!best || best.likeness < SURE_FROM) return undefined;
  // The same name wins over a longer one that begins with it: ITC over ITC Hotels.
  const isAlone = !second || (best.likeness === 1 ? second.likeness < 1 : second.likeness < best.likeness - CLOSE);
  return isAlone ? best : undefined;
}

function likenessOf(short: string[], { symbol, name }: Company): number {
  const typed = short.join('');
  if (typed === symbol.toLowerCase().replace(/[^a-z0-9]/g, '')) return 1; // "TCS", and "O N G C"
  const full = wordsOf(name);
  if (typed === full.join('')) return 1;
  const initials = full.map((word) => word[0]).join('');
  if (short.length === 1 && typed.length >= 3 && (typed === initials || typed === `${initials}l`)) return 0.7; // "H P C L", with the l of Ltd.

  let [sum, at, skipped, strange] = [0, 0, 0, 0];
  for (const [i, word] of short.entries()) {
    const initialsHere = full.slice(at, at + word.length).map((next) => next[0]).join('');
    if (word.length > 1 && word === initialsHere && likenessOfWords(word, full[at]!) === 0) {
      sum += 0.75; // The "M & M" of "M & M Fin. Serv."
      at += word.length;
      continue;
    }
    const found = full.findIndex((candidate, k) => k >= at && likenessOfWords(word, candidate) > 0);
    if (i === 0 && found !== 0) return 0; // Another first word means another company.
    if (found === -1) {
      strange++;
      continue;
    }
    sum += likenessOfWords(word, full[found]!);
    skipped += found - at;
    at = found + 1;
  }
  // The end of a long name is often cut off. A word too many, or one missing in the middle, points to another company.
  return Math.min(sum / short.length - 0.2 * skipped - 0.1 * strange - 0.02 * Math.min(full.length - at, 5), 0.99);
}

function likenessOfWords(short: string, full: string): number {
  if (short === full) return 1;
  if (full.startsWith(short)) return short.length >= 3 ? 0.95 : 0.75;
  if (short.length >= 6 && isOneTypo(short, full)) return 0.9; // Fertilisers and Fertilizers
  if (short.length >= 2 && short[0] === full[0] && hasLettersInOrder(short, full)) return short.length >= 4 ? 0.85 : 0.75;
  return 0;
}

function hasLettersInOrder(short: string, full: string): boolean {
  let at = -1;
  return [...short].every((letter) => (at = full.indexOf(letter, at + 1)) !== -1);
}

/** Whether two words of the same length differ in one letter only. */
const isOneTypo = (a: string, b: string): boolean => a.length === b.length && [...a].filter((letter, i) => letter !== b[i]).length === 1;

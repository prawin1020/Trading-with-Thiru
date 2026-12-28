/**
 * What one page leaves for the next in the same window: the screen that was
 * open last, with its query as typed, and a condition to put into it.
 */
const ADDRESS = 'last-screen';
const TEXT = 'last-query';
const INSERTED = 'inserted-query';

/** A browser can refuse to store anything. Then a page simply starts afresh. */
const store = (key: string, value: string) => {
  try {
    sessionStorage.setItem(key, value);
  } catch {}
};
const read = (key: string) => {
  try {
    return sessionStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};

export function rememberScreen(search: string, text: string): void {
  store(ADDRESS, search);
  store(TEXT, text);
}

/** Adds a condition to the last query and gives the address of its screen. It is not run. */
export function insertCondition(condition: string): string {
  store(INSERTED, joined(read(TEXT), condition));
  return `/screener${read(ADDRESS)}`;
}

/** The query that was changed elsewhere, once. */
export function takeInserted(): string | undefined {
  const text = read(INSERTED);
  store(INSERTED, '');
  return text || undefined;
}

/** AND binds tighter than OR, so a query with an OR needs brackets before anything is added. */
export function joined(query: string, condition: string): string {
  const text = query.trim();
  if (text === '') return condition;
  return `${/\bor\b/i.test(text) ? `(${text})` : text} AND ${condition}`;
}

/**
 * The drop popover's search: entries are found by words in their title or aliases, every word of the query must be present, and better matches come first —
 * those whose title starts with it, then by how early it is found. `hasAll` and `wordsOf` sit
 * under the tools' own filtering (BitsMixer's port search); `searchEntries` is what a list type
 * into there. The operations sidebar has its own (`src-shared/typescript/utils/sidebar-search.ts`).
 */

/** An entry the search can find */
export interface PickerEntry {
  /** What the list shows */
  title: string;
  /** Words it can also be found by, in the language the list is shown in */
  aliases?: readonly string[];
}

/** Every word of the query is somewhere in `haystack` (a search's whole test) */
export function hasAll(haystack: string, query: string): boolean {
  return wordsOf(query).every(word => haystack.includes(word));
}

/** The query's words, lowercased: split on anything that isn't a letter, a digit or a dot */
export function wordsOf(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9.]+/)
    .filter(Boolean);
}

/** Where the query's first word is found in the title, lowercased: -1 when it isn't */
function titleHit(title: string, first: string): number {
  const index = title.toLowerCase().indexOf(first);
  return index < 0 ? Number.MAX_SAFE_INTEGER : index;
}

/**
 * Order found entries: titles that start with the query first, then by where its first word is
 * found. The order entries were given decides the rest.
 */
export function rank<T extends PickerEntry>(entries: T[], query: string): T[] {
  const words = wordsOf(query);
  const first = words[0] ?? '';
  return entries
    .map((entry, order) => ({ entry, order }))
    .sort((a, b) => {
      const aTitle = a.entry.title.toLowerCase();
      const bTitle = b.entry.title.toLowerCase();
      const aStarts = first !== '' && aTitle.startsWith(first) ? 0 : 1;
      const bStarts = first !== '' && bTitle.startsWith(first) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      const aHit = titleHit(aTitle, first);
      const bHit = titleHit(bTitle, first);
      if (aHit !== bHit) return aHit - bHit;
      return a.order - b.order;
    })
    .map(found => found.entry);
}

/** Filter by words in the title or the aliases, and rank what is found (a search's whole job) */
export function searchEntries<T extends PickerEntry>(entries: readonly T[], query: string): T[] {
  const haystack = (entry: T) => [entry.title, ...(entry.aliases ?? [])].join(' ').toLowerCase();
  const words = wordsOf(query);
  return rank(
    entries.filter(entry => words.every(word => haystack(entry).includes(word))),
    query
  );
}

/**
 * The drop popover's search: entries are found by words in their title or aliases, every word of
 * the query must be present, and better matches come first (`rank`). `hasAll` and `wordsOf` sit
 * under the tools' own filtering (BitsMixer's port search); `searchEntries` is what a list type
 * into there. The operations sidebar has its own (`src-shared/typescript/utils/sidebar-search.ts`).
 */

/** An entry the search can find */
export interface PickerEntry {
  /** What the list shows */
  title: string;
  /** Words it can also be found by, in the language the list is shown in */
  aliases?: readonly string[];
  /** On a wire: whether it takes the value only through a converter */
  converted?: boolean;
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
 * Order found entries: the title that is the query first, then titles that start with it, then by where its first word is
 * found. The order entries were given decides the rest. A title that starts with it but needs a
 * converter on the wire comes after the entries that take the value as it is and have the query as
 * an alias: "rotate" on a picture is Turn before Rotate bits, which reads the picture's bytes.
 */
export function rank<T extends PickerEntry>(entries: T[], query: string): T[] {
  const words = wordsOf(query);
  const first = words[0] ?? '';
  const typed = words.join(' ');
  const isTyped = (entry: T) => entry.title.toLowerCase() === typed;
  const starts = (entry: T) => first !== '' && entry.title.toLowerCase().startsWith(first);
  const converts = (entry: T) => !!entry.converted && starts(entry) && !isTyped(entry);
  const anyConverts = entries.some(converts);
  const place = (entry: T): number => {
    if (isTyped(entry)) return -1;
    if (starts(entry)) return converts(entry) ? 2 : 0;
    const named = entry.aliases?.some(alias => alias.toLowerCase() === typed);
    return anyConverts && !entry.converted && named ? 1 : 3;
  };
  return entries
    .map((entry, order) => ({ entry, order, place: place(entry) }))
    .sort((a, b) => {
      if (a.place !== b.place) return a.place - b.place;
      const aHit = titleHit(a.entry.title, first);
      const bHit = titleHit(b.entry.title, first);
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

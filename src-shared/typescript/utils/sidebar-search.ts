/**
 * The operations sidebar's list: its search, its groups, its pins and its folding. An entry
 * matches when every word typed is in its title, its id or its aliases; then, after those, when the
 * words are in its description. Pure. The command line's `ops` searches with it too.
 *
 * Not the drop-to-add popover's search (`src-app/features/node-canvas/picker/search.ts`), which has
 * no groups or descriptions and orders what it finds by where the words are in the title.
 */

/** What the sidebar's search reads of an entry */
export interface SidebarSearchEntry {
  /** What the entry is, for the pins kept between sessions: an op's id, a node's kind */
  key: string;
  title: string;
  aliases: readonly string[];
  description: string;
  /** Listed only while searching: an op's operation, found by its names */
  searchOnly?: boolean;
  /**
   * The id it's found by, as a name: the key when not given; empty for one whose key means nothing
   * to the user
   */
  searchId?: string;
}

export function searchWords(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length > 0);
}

function hasAll(text: string, ws: readonly string[]): boolean {
  return ws.every(w => text.includes(w));
}

/**
 * How well an entry's names match: the query is its title, its id, or a sign it's found by (-1: "<" finds Less
 * than before `<<`); its title starts with the query (0), a word of its title does
 * (1: "json" finds Parse JSON before an entry that only has it as an alias), an alias does (2),
 * the words are somewhere in its names (3)
 */
export function nameRank(e: SidebarSearchEntry, q: string): number {
  const title = e.title.toLowerCase();
  if (title === q || e.searchId?.toLowerCase() === q) return -1;
  if (!/[\p{L}\p{N}]/u.test(q) && e.aliases.includes(q)) return -1;
  if (title.startsWith(q)) return 0;
  if (title.split(/[\s\-/()]+/).some(w => w.startsWith(q))) return 1;
  if (e.aliases.some(a => a.toLowerCase().startsWith(q))) return 2;
  return 3;
}

/**
 * The entries that match, in order: by title, id or alias first (by `rank`), then by description;
 * within each, the given order
 */
export function searchSidebarEntries<E extends SidebarSearchEntry>(
  entries: readonly E[],
  query: string
): E[] {
  const ws = searchWords(query);
  if (ws.length === 0) return entries.filter(e => !e.searchOnly);
  const q = ws.join(' ');
  const strong: { e: E; rank: number; i: number }[] = [];
  const weak: E[] = [];
  entries.forEach((e, i) => {
    const names = [e.title, e.searchId ?? e.key, ...e.aliases].join('\n').toLowerCase();
    if (hasAll(names, ws)) strong.push({ e, rank: nameRank(e, q), i });
    else if (hasAll(e.description.toLowerCase(), ws)) weak.push(e);
  });
  return strong
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(s => s.e)
    .concat(weak);
}

/** A group of the list as shown: its entries, and whether they're shown or folded */
export interface SidebarGroup<E, G extends string> {
  group: G;
  entries: E[];
  open: boolean;
}

/**
 * The list's groups: without a search, every group in its own order, folded when its
 * key is in `folded`; while searching, the groups with a match in the order of their best match,
 * each keeping the search's order inside it, and all open (folding is ignored, and kept for when
 * the search is cleared). A group without an entry isn't shown
 */
export function sidebarGroups<E extends SidebarSearchEntry & { group: G }, G extends string>(
  entries: readonly E[],
  query: string,
  order: readonly G[],
  folded: readonly string[]
): SidebarGroup<E, G>[] {
  const searching = searchWords(query).length > 0;
  const found = searchSidebarEntries(entries, query);
  const groups: G[] = searching ? [...new Set(found.map(e => e.group))] : [...order];
  const closed = new Set(folded);
  return groups
    .map(group => ({
      group,
      entries: found.filter(e => e.group === group),
      open: searching || !closed.has(group),
    }))
    .filter(g => g.entries.length > 0);
}

/**
 * The pinned entries, in the order they were pinned: the keys that are entries
 * (one gone since, an op no longer in this build, is passed over)
 */
export function pinnedEntries<E extends SidebarSearchEntry>(
  entries: readonly E[],
  pinned: readonly string[]
): E[] {
  const byKey = new Map(entries.map(e => [e.key, e]));
  return pinned.map(k => byKey.get(k)).filter((e): e is E => !!e);
}

/** The pinned keys after one is toggled: added at the end when not pinned, else taken out */
export function togglePinned(pinned: readonly string[], key: string): string[] {
  return pinned.includes(key) ? pinned.filter(k => k !== key) : [...pinned, key];
}

/** The folded groups after a group's title is toggled: added when open, taken out when folded */
export function toggleFolded(folded: readonly string[], group: string): string[] {
  return folded.includes(group) ? folded.filter(g => g !== group) : [...folded, group];
}

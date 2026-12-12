/**
 * The picker's search (bitsmixer-nodes.md 4.6): an entry matches when every word typed is in its
 * title, its id or its aliases; then, after those, when the words are in its description. A user
 * chain has no id to find it by: its name and keywords, then its description. Pure.
 */

export interface PickerEntry {
  /** The op's id, or the kind (`file`, `monitor.hex`) */
  key: string;
  title: string;
  aliases: readonly string[];
  description: string;
  /** Listed only while searching: an op's operation, found by its names */
  searchOnly?: boolean;
  /**
   * The id it's found by, as a name: the key when not given; empty for one with no id of meaning
   * to the user (a user chain's random id)
   */
  searchId?: string;
}

function words(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(w => w.length > 0);
}

function hasAll(text: string, ws: readonly string[]): boolean {
  return ws.every(w => text.includes(w));
}

/**
 * How well an entry's names match: its title starts with the query (0), a word of its title does
 * (1: "json" finds Parse JSON before an entry that only has it as an alias), an alias does (2),
 * the words are somewhere in its names (3)
 */
function rank(e: PickerEntry, q: string): number {
  const title = e.title.toLowerCase();
  if (title.startsWith(q)) return 0;
  if (title.split(/[\s\-/()]+/).some(w => w.startsWith(q))) return 1;
  if (e.aliases.some(a => a.toLowerCase().startsWith(q))) return 2;
  return 3;
}

/**
 * The entries that match, in order: by title, id or alias first (by `rank`), then by description;
 * within each, the given order
 */
export function searchEntries<E extends PickerEntry>(entries: readonly E[], query: string): E[] {
  const ws = words(query);
  if (ws.length === 0) return entries.filter(e => !e.searchOnly);
  const q = ws.join(' ');
  const strong: { e: E; rank: number; i: number }[] = [];
  const weak: E[] = [];
  entries.forEach((e, i) => {
    const names = [e.title, e.searchId ?? e.key, ...e.aliases].join('\n').toLowerCase();
    if (hasAll(names, ws)) strong.push({ e, rank: rank(e, q), i });
    else if (hasAll(e.description.toLowerCase(), ws)) weak.push(e);
  });
  return strong
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(s => s.e)
    .concat(weak);
}

/** A group of the list as shown: its entries, and whether they're shown or folded */
export interface PickerGroup<E, G extends string> {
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
export function pickerGroups<E extends PickerEntry & { group: G }, G extends string>(
  entries: readonly E[],
  query: string,
  order: readonly G[],
  folded: readonly string[]
): PickerGroup<E, G>[] {
  const searching = words(query).length > 0;
  const found = searchEntries(entries, query);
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
export function pinnedEntries<E extends PickerEntry>(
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

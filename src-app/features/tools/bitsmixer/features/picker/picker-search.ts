/**
 * The picker's search (bitsmixer-nodes.md 4.6): an entry matches when every word typed is in its
 * title, its id or its aliases; then, after those, when the words are in its description. Pure.
 */

export interface PickerEntry {
  /** The op's id, or the kind (`file`, `monitor.hex`) */
  key: string;
  title: string;
  aliases: readonly string[];
  description: string;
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
 * The entries that match, in order: by title, id or alias first (a title that starts with the
 * query before the others), then by description; within each, the given order
 */
export function searchEntries<E extends PickerEntry>(entries: readonly E[], query: string): E[] {
  const ws = words(query);
  if (ws.length === 0) return [...entries];
  const q = ws.join(' ');
  const strong: { e: E; starts: boolean }[] = [];
  const weak: E[] = [];
  for (const e of entries) {
    const names = [e.title, e.key, ...e.aliases].join('\n').toLowerCase();
    if (hasAll(names, ws)) {
      strong.push({
        e,
        starts:
          e.title.toLowerCase().startsWith(q) || e.aliases.some(a => a.toLowerCase().startsWith(q)),
      });
    } else if (hasAll(e.description.toLowerCase(), ws)) {
      weak.push(e);
    }
  }
  return [...strong.filter(s => s.starts), ...strong.filter(s => !s.starts)]
    .map(s => s.e)
    .concat(weak);
}

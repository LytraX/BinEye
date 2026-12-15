/**
 * The documentation's search: the operations sidebar's own order (names first, then what's inside),
 * with a page whose title or other name is exactly what was typed before all others.
 */
import type { DocSearchEntry } from '@shared/docs/page';
import {
  searchSidebarEntries,
  type SidebarSearchEntry,
} from '@features/node-canvas/picker/ops-sidebar-search';

export interface DocHit extends SidebarSearchEntry {
  entry: DocSearchEntry;
}

/** More than this nobody reads: another letter finds it */
const MOST = 40;

export function searchable(entries: readonly DocSearchEntry[]): DocHit[] {
  return entries.map(entry => ({
    key: entry.address,
    title: entry.title,
    aliases: entry.aliases,
    description: entry.words.join('\n'),
    searchId: entry.id ?? '',
    entry,
  }));
}

export function searchDocs(hits: readonly DocHit[], query: string): DocSearchEntry[] {
  const typed = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!typed) return [];
  const exact = ({ title, aliases }: DocHit) =>
    title.toLowerCase() === typed ? 0 : aliases.some(a => a.toLowerCase() === typed) ? 1 : 2;
  return searchSidebarEntries(hits, typed)
    .map(hit => ({ hit, rank: exact(hit) }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, MOST)
    .map(({ hit }) => hit.entry);
}

/**
 * What the picker lists: the entries the search finds, in their groups, the pinned ones on top.
 */
import { useMemo } from 'react';
import { pickerGroups, pinnedEntries, searchEntries } from './picker-search';
import { GROUP_ORDER, type Entry, type Group } from './entry';

export function usePickerGroups(
  entries: Entry[],
  query: string,
  folded: readonly string[],
  pinned: readonly string[]
) {
  const searching = query.trim().length > 0;
  const found = useMemo(() => searchEntries(entries, query), [entries, query]);
  // While searching, the groups come in the order of their best match ("json": Parse first),
  // each keeps the search's order inside it, and all are open; the folding comes back after
  const groups = useMemo(() => {
    const list = pickerGroups<Entry, Group>(entries, query, GROUP_ORDER, folded);
    const at = list.findIndex(g => g.group === 'chains');
    if (at >= 0 && searching) {
      // The library's first, then the document's own under their line, each in the search's order
      const found = list[at].entries;
      list[at] = {
        ...list[at],
        entries: [...found.filter(e => !e.inDocument), ...found.filter(e => e.inDocument)],
      };
    } else if (at < 0) {
      // The Chains group stays, its + and ⋯ on its title, though it lists nothing: in its place
      // without a search, after the matches with one
      const next = list.findIndex(
        g => GROUP_ORDER.indexOf(g.group) > GROUP_ORDER.indexOf('chains')
      );
      list.splice(searching || next < 0 ? list.length : next, 0, {
        group: 'chains',
        entries: [],
        open: searching || !folded.includes('chains'),
      });
    }
    // The pinned entries on top while the search is empty
    const pins = searching ? [] : pinnedEntries(entries, pinned);
    return pins.length > 0
      ? [{ group: 'pinned' as Group, entries: pins, open: !folded.includes('pinned') }, ...list]
      : list;
  }, [entries, query, folded, pinned, searching]);
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);
  return { searching, found, groups, pinnedSet };
}

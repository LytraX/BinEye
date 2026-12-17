/**
 * What the operations sidebar lists: the entries the search finds, in their groups, the pinned
 * ones on top.
 */
import { useMemo } from 'react';
import {
  pinnedEntries,
  searchSidebarEntries,
  sidebarGroups,
  type SidebarGroup,
  type SidebarSearchEntry,
} from '@shared/utils/sidebar-search';

/** The pinned entries' group, the sidebar's own: no tool gives a group this key */
export const PINNED_GROUP = 'pinned';

/**
 * A tool's say on the groups before they're shown (one that stays though it lists nothing, an
 * order of its own inside one): stable, such as a function of its module
 */
export type ArrangeGroups<E> = (
  groups: SidebarGroup<E, string>[],
  state: { searching: boolean; folded: readonly string[] }
) => SidebarGroup<E, string>[];

export function useSidebarGroups<E extends SidebarSearchEntry & { group: string }>(
  entries: readonly E[],
  query: string,
  order: readonly string[],
  folded: readonly string[],
  pinned: readonly string[],
  arrange?: ArrangeGroups<E>
) {
  const searching = query.trim().length > 0;
  const found = useMemo(() => searchSidebarEntries(entries, query), [entries, query]);
  // While searching, the groups come in the order of their best match ("json": Parse first),
  // each keeps the search's order inside it, and all are open; the folding comes back after
  const groups = useMemo(() => {
    const listed = sidebarGroups<E, string>(entries, query, order, folded);
    const list = arrange ? arrange(listed, { searching, folded }) : listed;
    // The pinned entries on top while the search is empty
    const pins = searching ? [] : pinnedEntries(entries, pinned);
    return pins.length > 0
      ? [{ group: PINNED_GROUP, entries: pins, open: !folded.includes(PINNED_GROUP) }, ...list]
      : list;
  }, [entries, query, order, folded, pinned, searching, arrange]);
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);
  return { searching, found, groups, pinnedSet };
}

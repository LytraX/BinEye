/**
 * The picker's groups for the operations sidebar: their names and hovers in their order, and what
 * the *Chains* group asks for besides (bitsmixer-chains.md 5.1).
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SidebarGroupSpec } from '@features/node-canvas/picker/ops-sidebar-parts';
import type { ArrangeGroups } from '@features/node-canvas/picker/use-sidebar-groups';
import { GROUP_ORDER, type Entry, type Group } from './entry';

const OWN_GROUPS = ['inputs', 'requests', 'wiring', 'monitors', 'variables', 'chains'] as const;
const isOwnGroup = (group: Group): group is (typeof OWN_GROUPS)[number] =>
  (OWN_GROUPS as readonly Group[]).includes(group);

/** The groups: BitsMixer's own, then the ops' categories, whose hover says what their ops are */
export function usePickerGroups(): SidebarGroupSpec[] {
  const { t } = useTranslation();
  return useMemo(
    () =>
      GROUP_ORDER.map(group =>
        isOwnGroup(group)
          ? { key: group, name: t(`tools.bitsmixer.picker.groups.${group}`) }
          : {
              key: group,
              name: t(`tools.bitsmixer.picker.categories.${group}`),
              hint: t(`tools.bitsmixer.picker.categoryHints.${group}`),
            }
      ),
    [t]
  );
}

/**
 * The *Chains* group in its place: it stays though it lists nothing, for the buttons on its title,
 * and a search lists the library's chains before the document's own
 */
export const arrangeChains: ArrangeGroups<Entry> = (groups, { searching, folded }) => {
  const list = [...groups];
  const at = list.findIndex(g => g.group === 'chains');
  if (at >= 0 && searching) {
    // The library's first, then the document's own under their line, each in the search's order
    const found = list[at].entries;
    list[at] = {
      ...list[at],
      entries: [...found.filter(e => !e.inDocument), ...found.filter(e => e.inDocument)],
    };
  } else if (at < 0) {
    // In its place without a search, after the matches with one
    const place = (group: string) => GROUP_ORDER.indexOf(group as Group);
    const next = list.findIndex(g => place(g.group) > place('chains'));
    list.splice(searching || next < 0 ? list.length : next, 0, {
      group: 'chains',
      entries: [],
      open: searching || !folded.includes('chains'),
    });
  }
  return list;
};

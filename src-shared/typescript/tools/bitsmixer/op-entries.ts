/**
 * The ops as the palette's search finds them (`utils/sidebar-search.ts`): an entry for each op, and
 * one for each operation of an op whose operation is a choice (the Math ops, Reduce), found by its
 * own names ("add", "xor", "shl") and listed only while searching. The app's palette adds its
 * colours and signatures; the command line's `ops` lists them.
 */
import i18n from 'i18next';
import type { SidebarSearchEntry } from '../../utils/sidebar-search';
import { allOps, opText, opTitle, registerOpTexts } from './ops';
import type { OpCategory } from './ops';
import type { OpSpec } from './op-spec';
import { opFieldDescription } from './op-texts';

export interface OpEntry extends SidebarSearchEntry {
  group: OpCategory;
  spec: OpSpec;
  hover?: string;
  /** An operation's entry: the op set to it */
  params?: Record<string, string>;
}

export function opEntries(): OpEntry[] {
  registerOpTexts();
  const listed = allOps().filter(spec => !spec.internal);
  const ops = listed.map(
    (spec): OpEntry => ({
      key: spec.id,
      title: opTitle(spec.id),
      aliases: spec.aliases ?? [],
      description: opText(spec.id, 'description'),
      group: spec.category,
      spec,
    })
  );
  const picks = listed.flatMap(spec =>
    spec.params
      .filter(p => p.picks)
      .flatMap(p => {
        const path = `params.${p.id}`;
        const tooltip = opText(spec.id, `${path}.tooltip`);
        const description = opFieldDescription({
          description: opText(spec.id, `${path}.description`, { defaultValue: '' }),
          tooltip,
        });
        return Object.entries(p.picks ?? {}).map(
          ([value, names]): OpEntry => ({
            key: `${spec.id}#${value}`,
            title: i18n.t('tools.bitsmixer.picker.pick', {
              operation: opText(spec.id, `params.${p.id}.values.${value}`),
              op: opTitle(spec.id),
            }),
            aliases: names,
            description,
            hover: tooltip,
            group: spec.category,
            spec,
            params: { [p.id]: value },
            searchOnly: true,
          })
        );
      })
  );
  return [...ops, ...picks];
}

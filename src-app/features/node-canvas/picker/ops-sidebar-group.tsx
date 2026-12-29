import { hintProps } from '@ui/controls/hint-tooltip';
/**
 * A group of the sidebar: its title, which folds it (a plain one while searching, when every group
 * with a match is open), and its rows.
 */
import { Fragment, type ReactNode } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuChevronDown } from 'react-icons/lu';
import type { SidebarEntry, SidebarGroupSpec, SidebarSlots } from './ops-sidebar-parts';
import type { SidebarGroup } from '@shared/utils/sidebar-search';
import { PINNED_GROUP } from './use-sidebar-groups';
import styles from './ops-sidebar.module.scss';

export function SidebarGroupView<E extends SidebarEntry>({
  spec,
  group,
  searching,
  slots,
  onToggle,
  children,
}: {
  spec: SidebarGroupSpec;
  group: SidebarGroup<E, string>;
  searching: boolean;
  slots: SidebarSlots<E>;
  onToggle: (key: string) => void;
  /** An entry's row */
  children: (entry: E) => ReactNode;
}) {
  const { t } = useTranslation();
  const { name, hint } = spec;
  const { group: key, entries, open } = group;
  const tools = slots.groupTools?.(key);
  // The pinned entries are of many groups: what sets some apart in their own says nothing there
  const apart = !searching && key !== PINNED_GROUP;
  return (
    <section className={styles.group} data-picker-group={key}>
      {searching ? (
        <h3
          className={cc([styles.groupTitle, tools && styles.groupTitleTools])}
          {...hintProps({ help: hint })}
        >
          {tools ? <span className={styles.groupName}>{name}</span> : name}
          {tools}
        </h3>
      ) : (
        // The title is the group's toggle; folded, it shows its count
        <h3
          className={cc([
            styles.groupTitle,
            styles.groupTitleToggle,
            tools && styles.groupTitleTools,
          ])}
        >
          <button
            type="button"
            className={styles.groupToggle}
            aria-expanded={open}
            {...hintProps({
              help: [hint, t(open ? 'ui.opsSidebar.fold' : 'ui.opsSidebar.unfold')]
                .filter(Boolean)
                .join('\n'),
            })}
            data-picker-nav
            data-picker-toggle={key}
            onClick={() => onToggle(key)}
          >
            <span className={styles.groupName}>{name}</span>
            {!open && (
              <span
                className={styles.groupCount}
                aria-label={t('ui.opsSidebar.count', { count: entries.length })}
              >
                {entries.length}
              </span>
            )}
            <LuChevronDown
              className={cc([styles.chevron, !open && styles.chevronFolded])}
              aria-hidden
            />
          </button>
          {tools}
        </h3>
      )}
      {open && !searching && entries.length === 0 && slots.groupEmpty?.(key)}
      {open &&
        entries.map(entry => (
          <Fragment key={entry.key}>
            {apart && entry.dividerBefore && <div className={styles.divider} role="presentation" />}
            {slots.before?.(entry, { key, entries })}
            {children(entry)}
          </Fragment>
        ))}
    </section>
  );
}

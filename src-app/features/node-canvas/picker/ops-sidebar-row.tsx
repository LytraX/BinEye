/**
 * An entry's row: its colour bar, its title and note, its pin, with the tool's slots in their
 * places.
 */
import type { CSSProperties, MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { LuPin } from 'react-icons/lu';
import { PinnedIcon, RowAction, type SidebarEntry, type SidebarSlots } from './ops-sidebar-parts';
import styles from './ops-sidebar.module.scss';

/** The entry's colour bar, or the tool's mark in its place, then its symbol: the row's, the ghost's */
export function EntryMark<E extends SidebarEntry>({
  entry,
  shown,
  slots,
}: {
  entry: E;
  shown: readonly E[];
  slots: SidebarSlots<E>;
}) {
  return (
    <>
      {slots.mark?.(entry) ?? <span className={styles.swatch} />}
      {slots.symbol?.(entry, shown)}
    </>
  );
}

export function SidebarRow<E extends SidebarEntry>({
  entry,
  shown,
  pinned,
  slots,
  onPress,
  onAdd,
  onTogglePin,
}: {
  entry: E;
  /** The entries listed with it */
  shown: readonly E[];
  pinned: boolean;
  slots: SidebarSlots<E>;
  /** A press of the pointer: a click or a drag comes of it */
  onPress: (e: MouseEvent<HTMLElement>, entry: E) => void;
  onAdd: (entry: E, row: HTMLElement) => void;
  onTogglePin: (key: string) => void;
}) {
  const { t } = useTranslation();
  const own = slots.rowProps?.(entry);
  const title = [
    entry.description,
    entry.noteHint ?? entry.note,
    t('ui.opsSidebar.addHint'),
    t(pinned ? 'ui.opsSidebar.unpinHint' : 'ui.opsSidebar.pinHint'),
  ]
    .filter(Boolean)
    .join('\n');
  const pinLabel = t(pinned ? 'ui.opsSidebar.unpin' : 'ui.opsSidebar.pin');
  return (
    <div
      role="listitem"
      tabIndex={-1}
      title={title}
      {...own}
      className={cc([styles.entry, own?.className])}
      style={{ '--entry-color': entry.color } as CSSProperties}
      data-picker-entry={entry.key}
      data-picker-pinned={pinned || undefined}
      data-picker-nav
      onMouseDown={e => onPress(e, entry)}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        // A Space comes prevented (the canvas pans while it's held) and adds all the same: only a
        // key the tool's own handler took is left to it
        const prevented = e.defaultPrevented;
        own?.onKeyDown?.(e);
        if (!prevented && e.defaultPrevented) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onAdd(entry, e.currentTarget);
        }
        // P pins or unpins the focused entry
        if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          onTogglePin(entry.key);
        }
      }}
    >
      <EntryMark entry={entry} shown={shown} slots={slots} />
      {slots.title?.(entry) ?? (
        <span className={styles.titles}>
          <span className={styles.title}>{entry.title}</span>
          {entry.note && <span className={styles.note}>{entry.note}</span>}
        </span>
      )}
      {slots.trail?.(entry)}
      {slots.end?.(entry, pinned) ?? (
        <RowAction
          shown={pinned}
          className={styles.pin}
          aria-pressed={pinned}
          aria-label={pinLabel}
          title={pinLabel}
          data-picker-pin={entry.key}
          onClick={e => {
            e.stopPropagation();
            onTogglePin(entry.key);
          }}
        >
          {pinned ? <PinnedIcon /> : <LuPin aria-hidden />}
        </RowAction>
      )}
    </div>
  );
}

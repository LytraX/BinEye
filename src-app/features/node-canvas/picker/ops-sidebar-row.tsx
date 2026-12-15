/**
 * An entry's row: its colour bar, its title and note, its pin, with the tool's slots in their
 * places.
 */
import { useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { LuPin } from 'react-icons/lu';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { PinnedIcon, RowAction, type SidebarEntry, type SidebarSlots } from './ops-sidebar-parts';
import styles from './ops-sidebar.module.scss';

/** The entry's colour bar, or the tool's mark in its place: the row's, the ghost's */
export function EntryMark<E extends SidebarEntry>({
  entry,
  slots,
}: {
  entry: E;
  slots: SidebarSlots<E>;
}) {
  return slots.mark?.(entry) ?? <span className={styles.swatch} />;
}

export function SidebarRow<E extends SidebarEntry>({
  entry,
  pinned,
  slots,
  onPress,
  onAdd,
  onTogglePin,
}: {
  entry: E;
  pinned: boolean;
  slots: SidebarSlots<E>;
  /** A press of the pointer: a click or a drag comes of it */
  onPress: (e: MouseEvent<HTMLElement>, entry: E) => void;
  onAdd: (entry: E, row: HTMLElement) => void;
  onTogglePin: (key: string) => void;
}) {
  const { t } = useTranslation();
  const own = slots.rowProps?.(entry);
  const titleRef = useRef<HTMLSpanElement>(null);
  // A narrow panel cuts the title: then the hover has it whole too
  const [cut, setCut] = useState(false);
  const title = [
    entry.fullName ?? (cut && entry.title),
    entry.hover ?? entry.description,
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
      onMouseEnter={() => {
        const shown = titleRef.current;
        setCut(!!shown && shown.scrollWidth > shown.clientWidth);
      }}
      onMouseDown={e => onPress(e, entry)}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        // A key the tool's own handler took is left to it
        own?.onKeyDown?.(e);
        if (e.defaultPrevented) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          // Held, it adds one
          if (!e.repeat) onAdd(entry, e.currentTarget);
        }
        // P pins or unpins the focused entry
        if (isShortcut(e, 'entry.pin')) {
          e.preventDefault();
          onTogglePin(entry.key);
        }
      }}
    >
      <EntryMark entry={entry} slots={slots} />
      {slots.title?.(entry) ?? (
        <span className={styles.titles}>
          <span ref={titleRef} className={styles.title}>
            {entry.title}
          </span>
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

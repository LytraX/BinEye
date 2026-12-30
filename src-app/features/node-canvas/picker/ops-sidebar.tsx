/**
 * The operations sidebar: the panel at a sheet's left that lists what can be added to it, in groups
 * with a search box on top. A click (or Enter, or Space on a focused row) adds an entry; a drag
 * places it where it's dropped on the sheet. Every tool with a node sheet uses it: it takes data
 * and callbacks and reads no tool's store, and a tool's own parts go in its `slots`
 * (docs/en/architecture/node-canvas/README.md, "The operations sidebar").
 *
 * - **The panel:** its right edge is a splitter between `OPS_SIDEBAR_WIDTH`'s limits; closed it
 *   takes no width. The toolbar opens and closes it, and focuses its search
 *   (ops-sidebar-toggles.tsx).
 * - **The groups** fold by their titles, except while searching, when every group with a match is
 *   open.
 * - **The pins:** any entry is pinned by the pin on its row's hover, or P on a focused row. The
 *   pinned ones are a group at the top, in the order they were pinned, while the search is empty,
 *   and keep their mark in its results.
 * - **The settings** (the width, open, what's folded, what's pinned) are the tool's to keep.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuSearch, LuX } from 'react-icons/lu';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { Splitter } from '@ui/controls/splitter';
import { dropZoomWheel } from '@ui/own-wheel';
import { useNodeCanvasEngine } from '../engine/engine-context';
import { SidebarGroupView } from './ops-sidebar-group';
import type { SidebarEntry, SidebarGroupSpec, SidebarSlots } from './ops-sidebar-parts';
import { EntryMark, SidebarRow } from './ops-sidebar-row';
import { lineOfColour } from '@shared/theme/node-lines';
import { toggleFolded, togglePinned } from '@shared/utils/sidebar-search';
import {
  OPS_SIDEBAR_WIDTH,
  type OpsSidebarSettings,
  type SetOpsSidebarSetting,
} from './ops-sidebar-settings';
import { useEntryDrag, type EntryDrop } from './use-entry-drag';
import { useMoreBelow } from './use-more-below';
import { PINNED_GROUP, useSidebarGroups, type ArrangeGroups } from './use-sidebar-groups';
import styles from './ops-sidebar.module.scss';

const NO_SLOTS = {};

export interface OpsSidebarProps<E extends SidebarEntry> {
  /** Every entry, in its group's order */
  entries: readonly E[];
  /** The groups, in their order; stable, as `entries` is */
  groups: readonly SidebarGroupSpec[];
  settings: OpsSidebarSettings;
  onSetting: SetOpsSidebarSetting;
  /** A count of the toolbar's asks for the search: each new one focuses the search box */
  searchAsk: number;
  /** An entry clicked, or chosen by the keys; `row` is its row, for what opens beside it */
  onAdd: (entry: E, row: HTMLElement) => void;
  /** An entry let go on the canvas */
  onDrop: (entry: E, at: EntryDrop) => void;
  /** The tool's say on the groups shown */
  arrange?: ArrangeGroups<E>;
  slots?: SidebarSlots<E>;
}

const dropWheel = (el: HTMLElement | null) => (el ? dropZoomWheel(el) : undefined);

export function OpsSidebar<E extends SidebarEntry>({
  entries,
  groups: specs,
  settings: { width, open, folded, pinned },
  onSetting,
  searchAsk,
  onAdd,
  onDrop,
  arrange,
  slots = NO_SLOTS,
}: OpsSidebarProps<E>) {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const panelId = useId();
  // The toolbar's search: each ask focuses the search box once the panel is open
  const searchDone = useRef(searchAsk);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const { listRef, moreBelow, measure } = useMoreBelow(open);
  useEffect(() => {
    if (open && searchAsk !== searchDone.current) {
      searchDone.current = searchAsk;
      searchRef.current?.focus();
    }
  }, [open, searchAsk]);

  const byKey = useMemo(() => new Map(specs.map(spec => [spec.key, spec])), [specs]);
  const order = useMemo(() => specs.map(spec => spec.key), [specs]);
  const { searching, found, groups, pinnedSet } = useSidebarGroups(
    entries,
    query,
    order,
    folded,
    pinned,
    arrange
  );
  // A new search changes the list's height
  useEffect(measure, [groups, measure]);
  const togglePin = (key: string) => onSetting('pinned', togglePinned(pinned, key));

  const { ghost, onPress } = useEntryDrag<E>(engine, onAdd, onDrop);

  // Up and Down move through the titles and the entries shown; Up from the first goes back to the
  // search box
  const navItems = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-picker-nav]') ?? []);
  const onListKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = navItems();
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === 'ArrowUp') {
      if (i === 0) searchRef.current?.focus();
      else items[i - 1].focus();
    } else if (i < items.length - 1) {
      items[i + 1].focus();
    }
  };
  // The search's Enter: its best match, with its row (the search box when its group is folded)
  const addFirst = () => {
    const first = found[0];
    if (!first) return;
    const row = navItems().find(item => item.dataset.pickerEntry === first.key);
    const by = row ?? searchRef.current;
    if (by) onAdd(first, by);
  };

  if (!open) return null;

  return (
    <aside
      ref={dropWheel}
      id={panelId}
      className={styles.root}
      style={{ width }}
      aria-label={t('ui.opsSidebar.search')}
    >
      <div className={styles.search}>
        <div className={styles.searchBox}>
          <LuSearch className={styles.searchIcon} aria-hidden />
          <input
            ref={searchRef}
            className={cc([styles.searchInput, query && styles.withClear])}
            value={query}
            placeholder={t('ui.opsSidebar.search')}
            aria-label={t('ui.opsSidebar.search')}
            spellCheck={false}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter') addFirst();
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                navItems()[0]?.focus();
              }
            }}
          />
          {query && (
            <button
              type="button"
              className={styles.clear}
              aria-label={t('ui.opsSidebar.clear')}
              onClick={() => {
                setQuery('');
                searchRef.current?.focus();
              }}
            >
              <LuX />
            </button>
          )}
        </div>
      </div>
      <div className={styles.listWrap} data-picker-list-wrap>
        <div
          ref={listRef}
          className={styles.list}
          role="list"
          onScroll={measure}
          onKeyDown={onListKeyDown}
        >
          <div className={styles.listContent}>
            {groups.every(g => g.entries.length === 0) && searching && (
              <div className={styles.noMatch}>{t('ui.opsSidebar.noMatch', { query })}</div>
            )}
            {groups.map(group => (
              <SidebarGroupView
                key={group.group}
                spec={
                  byKey.get(group.group) ?? {
                    key: group.group,
                    name: group.group === PINNED_GROUP ? t('ui.opsSidebar.pinned') : group.group,
                  }
                }
                group={group}
                searching={searching}
                slots={slots}
                onToggle={key => onSetting('folded', toggleFolded(folded, key))}
              >
                {entry => (
                  <SidebarRow
                    entry={entry}
                    pinned={pinnedSet.has(entry.key)}
                    slots={slots}
                    onPress={onPress}
                    onAdd={onAdd}
                    onTogglePin={togglePin}
                  />
                )}
              </SidebarGroupView>
            ))}
          </div>
        </div>
        {moreBelow && <div className={styles.fade} data-picker-fade aria-hidden />}
        <FlexyScrollbar
          contentRef={listRef}
          orientation="vertical"
          size={6}
          visibleOnHover={false}
          backgroundColor="transparent"
        />
      </div>
      <Splitter
        value={width}
        min={OPS_SIDEBAR_WIDTH.min}
        max={OPS_SIDEBAR_WIDTH.max}
        defaultValue={OPS_SIDEBAR_WIDTH.default}
        label={t('ui.opsSidebar.resize')}
        title={t('ui.opsSidebar.resizeHint')}
        controls={panelId}
        className={styles.edge}
        onChange={value => onSetting('width', value)}
      />
      {ghost && (
        <div
          className={styles.ghost}
          style={
            {
              left: ghost.x + 8,
              top: ghost.y + 8,
              '--entry-color': lineOfColour(ghost.entry.color),
            } as CSSProperties
          }
        >
          <EntryMark entry={ghost.entry} slots={slots} />
          {ghost.entry.title}
        </div>
      )}
    </aside>
  );
}

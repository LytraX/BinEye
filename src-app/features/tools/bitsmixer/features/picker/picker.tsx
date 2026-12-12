/**
 * The picker (bitsmixer-nodes.md 4.6, first half): a sidebar of the op categories with a search box
 * on top. Each entry shows its title, its category's colour, and its input and output glyphs. A
 * click adds the node in a free spot of the visible area; a drag places it where it's dropped on
 * the sheet. The inputs (a file) and the monitors are in it too, first, each in a group
 * of its own with its own colour: a monitor is a view, never an input.
 *
 * The panel: its right edge is a splitter (`ui/controls/splitter`) between
 * `PICKER_WIDTH`'s limits; the canvas toolbar's toggle closes it (it takes no width then) and opens
 * it, and the toolbar's search opens it with the search focused (`surface/panel-toggles.tsx`); each
 * group folds by its title, except while searching, when every group with a match is open. The
 * width, whether it's open and the folded groups are preferences (`bm-settings`), not the
 * document's.
 *
 * Pins: any entry (an op, a source, a view) is pinned by the pin on its row's
 * hover, or P on a focused row; pinned entries are a group at the top, in the order they were
 * pinned, while the search is empty, and keep their pin mark in a search's results. Nothing is
 * pinned by default; the pins are a preference too (`bm-settings`'s `picker.pinned`).
 *
 * Chains (bitsmixer-chains.md 5.1, chain-entries.ts): a built-in chain in its category among the
 * ops; the *Chains* group, after the monitors, with the library's chains and, quietly, "In this
 * document"; its title's `+` is *New chain*, its `⋯` the library's place. A chain entry has the
 * chain mark before its title, its hover (chain-entry-hint.tsx, the checks run as it opens) and its
 * menu (a right-click, or its `⋯`: chain-entry-menu.tsx).
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuEllipsis, LuPin, LuPlus, LuSearch, LuX } from 'react-icons/lu';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { newChain } from '@/bitsmixer/stores/open-chain';
import { ChainRow } from '@/bitsmixer/features/library/chain-row';
import { openLibraryPlace } from '@/bitsmixer/features/library/library-place';
import { useChainEntries } from './chain-entries';
import { ChainEntryHint } from './chain-entry-hint';
import { ChainEntryMenu } from './chain-entry-menu';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { Splitter } from '@ui/controls/splitter';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { PICKER_WIDTH, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { usePanelAsks } from '@/bitsmixer/features/surface/panel-toggles';
import { isMonitorKind, MonitorIcon } from '@/bitsmixer/features/nodes/monitor-icon';
import { freeSpot } from '@/bitsmixer/features/sheets/bitsmixer-sheet/placement';
import { estimatedSize } from '@/bitsmixer/stores/node-sizes';
import { toggleFolded, togglePinned } from './picker-search';
import styles from './picker.module.scss';
import type { Entry } from './entry';
import { useEntries } from './use-entries';
import { Glyph } from './glyph';
import { useMoreBelow } from './use-more-below';
import { usePickerGroups } from './use-picker-groups';

/** A drag must move this far before it's a drag, not a click */
const DRAG_THRESHOLD = 4;

export function Picker() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const entries = useEntries();
  const { rows: chainRows } = useChainEntries();
  const anyChains = chainRows.some(r => r.place !== 'category');
  const panelId = useId();
  const { width, open, folded, pinned } = useBmSettings(s => s.picker);
  const setPicker = useBmSettings(s => s.setPickerSetting);
  // The toolbar's search: each ask focuses the search box once the panel is open
  const searchAsk = usePanelAsks(s => s.search);
  const searchDone = useRef(searchAsk);
  const [query, setQuery] = useState('');
  const [ghost, setGhost] = useState<{ entry: Entry; x: number; y: number } | null>(null);
  // A chain entry's menu: the entry, and where it opens (its `⋯`, or the right-click's point)
  const [menu, setMenu] = useState<{
    entry: Entry;
    at: HTMLElement | { x: number; y: number };
  } | null>(null);
  // The entry whose menu the keys opened: Chrome follows the context menu key with a
  // `contextmenu` event at the row's middle, which mustn't move the menu off the row. A pointer
  // press clears it, so a right-click is never taken for one
  const keyMenu = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { listRef, moreBelow, measure } = useMoreBelow(open);
  useEffect(() => {
    if (open && searchAsk !== searchDone.current) {
      searchDone.current = searchAsk;
      searchRef.current?.focus();
    }
  }, [open, searchAsk]);

  const { searching, found, groups, pinnedSet } = usePickerGroups(entries, query, folded, pinned);
  // The open menu's chain as listed now, so its items follow a change of the library or the
  // document while it's open; a chain that isn't listed closes it
  const menuChain = menu ? entries.find(e => e.key === menu.entry.key)?.chain : undefined;
  useEffect(() => {
    if (menu && !menuChain) setMenu(null);
  }, [menu, menuChain]);
  const togglePin = (key: string) => setPicker('pinned', togglePinned(pinned, key));
  // A new search changes the list's height
  useEffect(measure, [groups, measure]);

  const add = (entry: Entry, at?: { x: number; y: number }) => {
    const store = useSheetStore.getState();
    const position = at ?? freeSpot(engine, store.nodes, entry.node);
    store.addNode(entry.node, position);
  };

  // A press on an entry: a click adds it in a free spot, a drag places it on the sheet
  const onEntryDown = (e: React.MouseEvent, entry: Entry) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end(ev);
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > DRAG_THRESHOLD) {
        dragging = true;
      }
      if (dragging) setGhost({ entry, x: ev.clientX, y: ev.clientY });
    };
    const end = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      setGhost(null);
      if (!dragging) {
        add(entry);
        return;
      }
      const target = document.elementFromPoint(ev.clientX, ev.clientY);
      const container = engine.getContainer();
      if (container && target && container.contains(target)) {
        // The node's top-left corner a little up and left of the pointer, as it was held
        const p = engine.screenToWorld(ev.clientX, ev.clientY);
        const size = estimatedSize(entry.node);
        add(entry, { x: Math.round(p.x - Math.min(40, size.width / 2)), y: Math.round(p.y - 12) });
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
  };

  // Up and Down move through the titles and the entries shown; Up from the first goes back to the
  // search box
  const navItems = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>('[data-picker-nav]') ?? []);
  const onListKeyDown = (e: React.KeyboardEvent) => {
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

  if (!open) return null;

  return (
    <aside
      id={panelId}
      className={styles.root}
      style={{ width }}
      aria-label={t('tools.bitsmixer.picker.search')}
    >
      <div className={styles.search}>
        <div className={styles.searchBox}>
          <LuSearch className={styles.searchIcon} aria-hidden />
          <input
            ref={searchRef}
            className={cc([styles.searchInput, query && styles.withClear])}
            value={query}
            placeholder={t('tools.bitsmixer.picker.search')}
            aria-label={t('tools.bitsmixer.picker.search')}
            spellCheck={false}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') setQuery('');
              if (e.key === 'Enter' && found[0]) add(found[0]);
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
              aria-label={t('tools.bitsmixer.picker.clear')}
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
      <div className={styles.listWrap} data-bm-picker-list-wrap>
        <div
          ref={listRef}
          className={styles.list}
          role="list"
          onScroll={measure}
          onKeyDown={onListKeyDown}
        >
          <div className={styles.listContent}>
            {groups.every(g => g.entries.length === 0) && searching && (
              <div className={styles.noMatch}>{t('tools.bitsmixer.picker.noMatch', { query })}</div>
            )}
            {groups.map(({ group, entries: list, open: groupOpen }) => {
              const isOps =
                group !== 'inputs' &&
                group !== 'wiring' &&
                group !== 'monitors' &&
                group !== 'chains' &&
                group !== 'pinned';
              const isChains = group === 'chains';
              const chainTools = isChains && (
                <>
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label={t('tools.bitsmixer.chainEdit.newChain')}
                    data-bm-new-chain
                    onClick={() => newChain()}
                  >
                    <LuPlus aria-hidden />
                    <HoverHint
                      hint={() => t('tools.bitsmixer.chainEdit.newChainHint')}
                      placement="top"
                    />
                  </button>
                  <button
                    type="button"
                    className={styles.iconButton}
                    aria-label={t('tools.bitsmixer.picker.chains.library')}
                    data-bm-library-open
                    onClick={() => openLibraryPlace()}
                  >
                    <LuEllipsis aria-hidden />
                    <HoverHint
                      hint={() => t('tools.bitsmixer.picker.chains.library')}
                      placement="top"
                    />
                  </button>
                </>
              );
              // The first of the document's own chains: "In this document" goes before it
              const firstOwn = isChains ? list.find(e => e.inDocument) : undefined;
              const name = isOps
                ? t(`tools.bitsmixer.picker.categories.${group}`)
                : t(`tools.bitsmixer.picker.groups.${group}`);
              // What the category's ops are, on the heading's hover
              const hint = isOps ? t(`tools.bitsmixer.picker.categoryHints.${group}`) : undefined;
              return (
                <section key={group} className={styles.group} data-picker-group={group}>
                  {searching ? (
                    <h3
                      className={cc([styles.groupTitle, isChains && styles.groupTitleTools])}
                      title={hint}
                    >
                      {isChains ? <span className={styles.groupName}>{name}</span> : name}
                      {chainTools}
                    </h3>
                  ) : (
                    // The title is the group's toggle; folded, it shows its count
                    <h3
                      className={cc([
                        styles.groupTitle,
                        styles.groupTitleToggle,
                        isChains && styles.groupTitleTools,
                      ])}
                    >
                      <button
                        type="button"
                        className={styles.groupToggle}
                        aria-expanded={groupOpen}
                        title={[
                          hint,
                          t(
                            groupOpen
                              ? 'tools.bitsmixer.picker.fold'
                              : 'tools.bitsmixer.picker.unfold'
                          ),
                        ]
                          .filter(Boolean)
                          .join('\n')}
                        data-picker-nav
                        data-picker-toggle={group}
                        onClick={() => setPicker('folded', toggleFolded(folded, group))}
                      >
                        <span className={styles.groupName}>{name}</span>
                        {!groupOpen && (
                          <span
                            className={styles.groupCount}
                            aria-label={t('tools.bitsmixer.picker.count', { count: list.length })}
                          >
                            {list.length}
                          </span>
                        )}
                        <LuChevronDown
                          className={cc([styles.chevron, !groupOpen && styles.chevronFolded])}
                          aria-hidden
                        />
                      </button>
                      {chainTools}
                    </h3>
                  )}
                  {isChains && groupOpen && !searching && list.length === 0 && !anyChains && (
                    <div className={styles.chainsEmpty} data-bm-chains-empty>
                      {t('tools.bitsmixer.picker.chains.empty')}
                    </div>
                  )}
                  {groupOpen &&
                    list.map(entry => {
                      const isPinned = pinnedSet.has(entry.key);
                      const chain = entry.chain;
                      return (
                        <React.Fragment key={entry.key}>
                          {entry === firstOwn && (
                            <div className={styles.subgroup} data-picker-subgroup="document">
                              {t('tools.bitsmixer.picker.chains.inDocument')}
                            </div>
                          )}
                          <div
                            role="listitem"
                            tabIndex={-1}
                            className={cc([
                              styles.entry,
                              isMonitorKind(entry.node.kind) && styles.monitorEntry,
                              chain && styles.chainEntry,
                            ])}
                            title={
                              chain
                                ? undefined
                                : [
                                    entry.description,
                                    entry.noteHint ?? entry.note,
                                    t('tools.bitsmixer.picker.addHint'),
                                    t(
                                      isPinned
                                        ? 'tools.bitsmixer.picker.unpinHint'
                                        : 'tools.bitsmixer.picker.pinHint'
                                    ),
                                  ]
                                    .filter(Boolean)
                                    .join('\n')
                            }
                            style={{ '--entry-color': entry.color } as React.CSSProperties}
                            data-picker-entry={entry.key}
                            data-picker-pinned={isPinned || undefined}
                            data-picker-nav
                            onMouseDown={e => onEntryDown(e, entry)}
                            onPointerDown={() => {
                              keyMenu.current = null;
                            }}
                            onContextMenu={
                              chain
                                ? e => {
                                    e.preventDefault();
                                    if (keyMenu.current === entry.key) {
                                      keyMenu.current = null;
                                      return;
                                    }
                                    setMenu({ entry, at: { x: e.clientX, y: e.clientY } });
                                  }
                                : undefined
                            }
                            onKeyDown={e => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                add(entry);
                              }
                              // A chain's menu: the context menu key, or Shift+F10
                              if (
                                chain &&
                                (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))
                              ) {
                                e.preventDefault();
                                keyMenu.current = entry.key;
                                setMenu({ entry, at: e.currentTarget });
                              }
                              // P pins or unpins the focused entry
                              if (
                                (e.key === 'p' || e.key === 'P') &&
                                !e.ctrlKey &&
                                !e.metaKey &&
                                !e.altKey
                              ) {
                                e.preventDefault();
                                togglePin(entry.key);
                              }
                            }}
                          >
                            {/* A monitor shows its own icon in place of the colour bar */}
                            {isMonitorKind(entry.node.kind) ? (
                              <MonitorIcon kind={entry.node.kind} className={styles.monitorIcon} />
                            ) : (
                              <span className={styles.swatch} />
                            )}
                            {chain ? (
                              <ChainRow
                                card={{ ...chain.version.card, name: entry.title }}
                                bar={false}
                                note={entry.note}
                              />
                            ) : (
                              <span className={styles.titles}>
                                <span className={styles.title}>{entry.title}</span>
                                {entry.note && <span className={styles.note}>{entry.note}</span>}
                              </span>
                            )}
                            <span className={styles.ports}>
                              {entry.inputs.map((port, i) => (
                                <Glyph key={`i${i}`} port={port} />
                              ))}
                              {(entry.inputs.length > 0 || entry.outputs.length > 0) && (
                                <span className={styles.arrow}>→</span>
                              )}
                              {entry.outputs.map((port, i) => (
                                <Glyph key={`o${i}`} port={port} />
                              ))}
                            </span>
                            {chain ? (
                              <button
                                type="button"
                                tabIndex={-1}
                                className={cc([
                                  styles.rowAction,
                                  styles.entryMenu,
                                  isPinned && styles.entryMenuPinned,
                                ])}
                                aria-label={t('tools.bitsmixer.picker.chains.menu')}
                                aria-expanded={menu?.entry.key === entry.key}
                                data-picker-menu={entry.key}
                                onMouseDown={e => e.stopPropagation()}
                                onClick={e => {
                                  e.stopPropagation();
                                  setMenu({ entry, at: e.currentTarget });
                                }}
                              >
                                <LuEllipsis className={styles.entryMenuIcon} aria-hidden />
                                {isPinned && <LuPin className={styles.entryPinIcon} aria-hidden />}
                              </button>
                            ) : (
                              <button
                                type="button"
                                tabIndex={-1}
                                className={cc([
                                  styles.rowAction,
                                  styles.pin,
                                  isPinned && styles.pinOn,
                                ])}
                                aria-pressed={isPinned}
                                aria-label={t(
                                  isPinned
                                    ? 'tools.bitsmixer.picker.unpin'
                                    : 'tools.bitsmixer.picker.pin'
                                )}
                                title={t(
                                  isPinned
                                    ? 'tools.bitsmixer.picker.unpin'
                                    : 'tools.bitsmixer.picker.pin'
                                )}
                                data-picker-pin={entry.key}
                                onMouseDown={e => e.stopPropagation()}
                                onClick={e => {
                                  e.stopPropagation();
                                  togglePin(entry.key);
                                }}
                              >
                                <LuPin aria-hidden />
                              </button>
                            )}
                            {chain && (
                              <ChainEntryHint
                                chain={chain}
                                hidden={menu?.entry.key === entry.key}
                              />
                            )}
                          </div>
                        </React.Fragment>
                      );
                    })}
                </section>
              );
            })}
          </div>
        </div>
        {moreBelow && <div className={styles.fade} data-bm-picker-fade aria-hidden />}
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
        min={PICKER_WIDTH.min}
        max={PICKER_WIDTH.max}
        defaultValue={PICKER_WIDTH.default}
        label={t('tools.bitsmixer.picker.resize')}
        title={t('tools.bitsmixer.picker.resizeHint')}
        controls={panelId}
        onChange={value => setPicker('width', value)}
      />
      {menuChain && menu && (
        <ChainEntryMenu
          chain={menuChain}
          at={menu.at}
          pinned={pinnedSet.has(menu.entry.key)}
          onPin={() => togglePin(menu.entry.key)}
          onClose={() => setMenu(null)}
        />
      )}
      {ghost && (
        <div
          className={styles.ghost}
          style={
            {
              left: ghost.x + 8,
              top: ghost.y + 8,
              '--entry-color': ghost.entry.color,
            } as React.CSSProperties
          }
        >
          {isMonitorKind(ghost.entry.node.kind) ? (
            <MonitorIcon kind={ghost.entry.node.kind} className={styles.monitorIcon} />
          ) : (
            <span className={styles.swatch} />
          )}
          {ghost.entry.title}
        </div>
      )}
    </aside>
  );
}

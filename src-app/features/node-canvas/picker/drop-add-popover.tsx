/**
 * The drop-to-add popover: a wire let go on empty canvas opens it at the point of the
 * release, and it offers the things the tool says can go there. Its frame is the canvas's —
 * a focused search the moment it opens, the arrow keys through the list, Enter to choose, Escape
 * (or a click outside) to cancel, leaving nothing — and the entries are the tool's: only what can
 * take what the wire carries, each with its glyph and the port the wire would land in. The tool
 * decides its own ordering (the pinned ones first); the search finds by title or alias.
 */
import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import cc from 'classcat';
import { useTranslation } from '@i18n';
import { searchEntries, type PickerEntry } from './search';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import menuStyles from '@ui/menu/menu.module.scss';
import styles from './drop-add-popover.module.scss';

/** One thing the popover offers; `key` is the tool's to recognise the choice by */
export interface DropEntry extends PickerEntry {
  key: string;
  title: string;
  /** Its mark: the tool draws the entry's signature or shape here, at the row's right edge,
   * in a glyph column of its own that lines up down the list */
  icon?: React.ReactNode;
  /** A quiet word after the title: the port the wire lands in, or why it can't be chosen */
  detail?: string;
  /** Long text at the detail's start, as a number's digits: cut before the title is */
  digits?: string;
  /** The heading it's listed under, over the first of those that follow each other */
  group?: string;
  /** What the group is in (its file): before it in the heading, and cut before it is */
  groupIn?: string;
  /** Offered above the rest (the junction), whatever the search says */
  pinned?: boolean;
  disabled?: boolean;
}

export interface DropAddPopoverProps<E extends DropEntry> {
  /** What the drag carries, in the tool's words, shown under the search */
  carrying?: string;
  /** The choices, in the tool's own order; `null`/empty shows the quiet nothing-found line */
  entries: readonly E[];
  /** Screen point the drop happened at: the popover opens there, inside the window */
  at: { x: number; y: number };
  /** How the list is searched, where the tool's own list has its own search (a stable function) */
  search?: (entries: readonly E[], query: string) => E[];
  onPick: (entry: E) => void;
  onCancel: () => void;
}

/** How far below the drop point the popover's top sits, and its margins from the window */
const OFFSET = 6;
const EDGE = 8;

const isSameGroup = (a: DropEntry, b?: DropEntry) =>
  a.group === b?.group && a.groupIn === b?.groupIn;

export function DropAddPopover<E extends DropEntry>({
  carrying,
  entries,
  at,
  search = searchEntries,
  onPick,
  onCancel,
}: DropAddPopoverProps<E>) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Pinned first (Reroute), then found-by-search, best first; the search never moves the pinned
  const shown = useMemo(() => {
    const pinned = entries.filter(entry => entry.pinned);
    const rest = entries.filter(entry => !entry.pinned);
    const found = query.trim() === '' ? rest : search(rest, query.trim());
    return [...pinned, ...found];
  }, [entries, query, search]);

  // The search has the focus the moment the popover opens, and never loses it by itself
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Enter takes the best match: a pinned entry on top only when it is that, and nothing (-1) when
  // nothing is found
  const searching = query.trim() !== '';
  const best = searching ? search(entries, query.trim())[0] : undefined;
  const nothing = searching && !best;
  const first = nothing ? -1 : best ? shown.indexOf(best) : 0;
  useEffect(() => setActive(first), [query, first]);

  // A chosen row scrolls into view when the arrows walk the list, the first one with its heading
  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelectorAll('[data-drop-add-row]')[active];
    (active === 0 ? list?.firstElementChild : row)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  // Keep it inside the window at the drop point: near an edge it flips to the other side
  const [shift, setShift] = useState({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const box = rootRef.current?.getBoundingClientRect();
    if (!box) return;
    let left = at.x + EDGE;
    let top = at.y + OFFSET;
    if (left + box.width > window.innerWidth - EDGE) left = at.x - EDGE - box.width;
    if (left < EDGE) left = EDGE;
    if (top + box.height > window.innerHeight - EDGE) top = at.y - OFFSET - box.height;
    if (top < EDGE) top = EDGE;
    setShift({ left: left - at.x, top: top - at.y });
  }, [at, shown.length, carrying]);

  // A click anywhere outside cancels, leaving nothing
  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onCancel();
    };
    // The pointer is released on empty canvas the instant the popover opens: ignore that click
    const timer = window.setTimeout(() => document.addEventListener('mousedown', away, true), 0);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', away, true);
    };
  }, [onCancel]);

  const pick = (entry: E | undefined) => {
    if (!entry || entry.disabled) return;
    onPick(entry);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(i => Math.min(i + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(i => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(shown[active]);
    }
  };

  return createPortal(
    <div
      ref={rootRef}
      className={`${menuStyles.contextMenu} ${styles.popover}`}
      style={{ left: at.x + shift.left, top: at.y + shift.top }}
      onKeyDown={onKeyDown}
      onMouseDown={e => {
        e.stopPropagation();
        // A press beside the search leaves it the focus, and with it the keys
        if (e.target !== inputRef.current) e.preventDefault();
      }}
      data-drop-add-popover="true"
    >
      <input
        ref={inputRef}
        className={styles.search}
        value={query}
        placeholder={t('ui.dropAdd.searchPlaceholder')}
        onChange={e => setQuery(e.target.value)}
        spellCheck={false}
      />
      {carrying !== undefined && <div className={styles.carrying}>{carrying}</div>}
      {/* The list scrolls under the app's scrollbar, drawn over its right edge */}
      <div className={styles.listWrap}>
        <div className={styles.list} ref={listRef}>
          {shown.map((entry, i) => (
            <Fragment key={entry.key}>
              {entry.group && !isSameGroup(entry, shown[i - 1]) && (
                <div className={styles.group}>
                  {entry.groupIn !== undefined && (
                    <>
                      <span className={styles.groupIn}>{entry.groupIn}</span>
                      <span>·</span>
                    </>
                  )}
                  <span className={styles.name}>{entry.group}</span>
                </div>
              )}
              <div
                data-drop-add-row={entry.key}
                className={cc([
                  styles.row,
                  i === active && styles.active,
                  entry.disabled && styles.disabled,
                ])}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(entry)}
              >
                <span className={cc([styles.title, entry.digits && styles.whole])}>
                  {entry.title}
                </span>
                {entry.detail !== undefined && (
                  <span className={cc([styles.detail, entry.digits && styles.long])}>
                    {entry.digits && <span className={styles.digits}>{entry.digits}</span>}
                    <span>{entry.detail}</span>
                  </span>
                )}
                {/* The entry's mark at the row's right edge, in a column of its own:
                the glyphs line up down the list, Reroute's mark with them */}
                {entry.icon !== undefined && <span className={styles.glyphs}>{entry.icon}</span>}
              </div>
            </Fragment>
          ))}
          {(nothing || shown.length === 0) && (
            <div className={styles.none}>
              {nothing ? t('ui.opsSidebar.noMatch', { query: query.trim() }) : t('ui.dropAdd.none')}
            </div>
          )}
        </div>
        <FlexyScrollbar
          contentRef={listRef}
          orientation="vertical"
          size={6}
          visibleOnHover={false}
          backgroundColor="transparent"
        />
      </div>
    </div>,
    document.body
  );
}

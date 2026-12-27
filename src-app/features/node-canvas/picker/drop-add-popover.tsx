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
import { formatShortcut } from '@ui/menu/utils';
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
  /**
   * A command of the sheet, by its shortcut's keys: the first row while nothing is typed, apart from
   * what can be added. A search finds it after the others that fit as well
   */
  command?: readonly string[];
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
  /** A paste in the search: true when it's the tool's, and the field gets nothing */
  onPaste?: (data: DataTransfer) => boolean;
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
  onPaste,
}: DropAddPopoverProps<E>) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const searching = query.trim() !== '';
  // Commands, pinned (Reroute), then found-by-search, best first; the search never moves the pinned.
  // A command found is after the entries that fit as well
  const { shown, best } = useMemo(() => {
    const commands = entries.filter(entry => entry.command);
    const pinned = entries.filter(entry => entry.pinned);
    const adds = entries.filter(entry => !entry.command);
    if (!searching) {
      const opened = [...commands, ...pinned, ...adds.filter(entry => !entry.pinned)];
      // The row that Enter takes in a list just opened
      return { shown: opened, best: opened.at(0) };
    }
    const found = search([...adds, ...commands], query.trim());
    // The best match: a pinned entry on top only when it is that, and none when nothing is found
    return { shown: [...pinned, ...found.filter(entry => !entry.pinned)], best: found.at(0) };
  }, [entries, query, search, searching]);

  // The highlighted row, by its key: the entries can change while the list is open
  const [held, setHeld] = useState<{ query: string; key: string | undefined } | null>(null);
  const highlight = (entry: E | undefined) => setHeld({ query, key: entry?.key });
  if (held?.query !== query) highlight(best);
  const kept = shown.findIndex(entry => entry.key === held?.key);
  const active = kept < 0 && best ? shown.indexOf(best) : kept;

  // The search has the focus the moment the popover opens, and never loses it by itself
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const nothing = searching && !best;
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
      highlight(shown[Math.min(active + 1, shown.length - 1)]);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      highlight(shown[Math.max(active - 1, 0)]);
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
        onPaste={e => {
          if (onPaste?.(e.clipboardData)) e.preventDefault();
        }}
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
                  entry.command && !searching && styles.command,
                ])}
                onMouseEnter={() => highlight(entry)}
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
                {entry.command && (
                  <span className={styles.keys}>{formatShortcut(entry.command)}</span>
                )}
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

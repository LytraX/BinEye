/**
 * The Tree monitor's view (UI.md, "The Tree monitor"): the rows on screen, from the open
 * containers (`tree-rows.ts`) and the record's reads (`use-record.ts`). Only the rows shown are
 * drawn; the scrollbar is the view's own (a row index, not a tall element), so a million rows
 * scroll as a hundred do.
 *
 * - **Keys** (the view has the focus once clicked): Up and Down move the selection, Left folds (or
 *   goes to the parent), Right unfolds (or goes to the first child), Home and End, Page Up and Page
 *   Down. The selection stays on screen. Ctrl+C (Cmd+C) copies the selected row's value; a
 *   right-click opens its copy menu.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuPin } from 'react-icons/lu';
import cc from 'classcat';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { rowAnchor } from '@ui/popover/row-anchor';
import {
  FORMAT,
  isComplexKey,
  isContainer,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { rowAt, rowOf, type OpenNode, type TreeRow } from '../tree-rows';
import type { RecordView } from '../use-record';
import { PIN_DRAG } from '../pin-drag';
import { RowActions } from '../row-actions';
import type { CopyMenuAt } from '../copy-menu';
import { isField } from '@utils/typing-target';
import type { ReaderTarget } from '../row-reader';
import styles from '../tree-view.module.scss';
import { coverForDrag } from '@ui/drag-cover';
import { ownerWindowOf } from '@ui/owner-window';
import { INDENT, TREE_ROW_HEIGHT, treeRowsFor } from './row-layout';
import { rangesOf } from './row-text';
import { COMMENT_READ, CommentRow } from './comment-row';
import { RowContent } from './row-content';
import { letterOf } from '@shared/shortcuts/shortcuts';

export interface TreeViewProps {
  width: number;
  height: number;
  /**
   * The height whose rows are read: the settled one while the corner is dragged, so
   * the rows a drag uncovers are asked for once it settles; `height` when absent
   */
  readHeight?: number;
  record: RecordView;
  root: OpenNode;
  top: number;
  selected: readonly number[] | null;
  /** Whether a row (its path of positions) is pinned: the tree marks it */
  pinned?: (path: readonly number[]) => boolean;
  /** Whether a row's item is a match of the Query whose field has the focus */
  matched?: (item: RecordItem) => boolean;
  onTop: (top: number) => void;
  onSelect: (path: number[]) => void;
  onToggle: (row: TreeRow, item: RecordItem, open: boolean) => void;
  /** The row's pin button (Pins); absent: no button */
  onPin?: (row: TreeRow, item: RecordItem) => void;
  /** A pin dragged onto a row (Pins: retargeting): its id, and the row */
  onDropPin?: (pin: string, row: TreeRow) => void;
  /** Ctrl+C (Cmd+C) on the selected row: copy its value */
  onCopy?: (row: TreeRow, item: RecordItem, target: ReaderTarget) => void;
  /** A right-click on a row (selected first): its copy menu, at the pointer */
  onRowMenu?: (row: TreeRow, item: RecordItem, at: CopyMenuAt, target: ReaderTarget) => void;
  /** Extra rows over the tree's: the missing pins (Pins) */
  children?: React.ReactNode;
}

function TreeViewComponent({
  width,
  height,
  readHeight,
  record,
  root,
  top,
  selected,
  pinned,
  matched,
  onTop,
  onSelect,
  onToggle,
  onPin,
  onDropPin,
  onCopy,
  onRowMenu,
  children,
}: TreeViewProps) {
  const [dropRow, setDropRow] = useState<number | null>(null);
  // The selection was moved by the keys: the selected row's cut key and value show whole
  const [keyFocus, setKeyFocus] = useState(false);
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const shown = treeRowsFor(height);
  const total = root.rows;
  const maxTop = Math.max(0, total - shown);
  const first = Math.min(top, maxTop);

  const rows: TreeRow[] = [];
  for (let r = first; r < Math.min(total, first + shown); r++) {
    const row = rowAt(root, r);
    if (row) rows.push(row);
  }

  // What the rows on screen need: their items, their parents' (a path's names), their bytes. A
  // drag of the corner shows what's held, and asks for the rows it uncovers once it settles
  const readShown = readHeight === undefined ? shown : treeRowsFor(readHeight);
  const selectedRow = selected ? rowOf(root, selected) : null;
  const firstAction = rows.findIndex(row => row.comment === undefined && record.item(row.item));
  const actionRow =
    selectedRow !== null && selectedRow >= first && selectedRow < first + rows.length
      ? selectedRow
      : first + firstAction;
  useEffect(() => {
    const wanted = rows.slice(0, readShown);
    if (selectedRow !== null && (selectedRow < first || selectedRow >= first + wanted.length)) {
      const selectedItem = rowAt(root, selectedRow);
      if (selectedItem) wanted.push(selectedItem);
    }
    const items = wanted.filter(r => r.comment === undefined).map(r => r.item);
    const ranges: { offset: number; length: number }[] = [];
    for (const r of wanted) {
      if (r.comment !== undefined) {
        // A comment row's bytes, as far as it shows
        const c = record.comments?.[r.comment];
        if (c) ranges.push({ offset: c.offset, length: Math.min(c.length, COMMENT_READ) });
        continue;
      }
      const it = record.item(r.item);
      if (it) ranges.push(...rangesOf(it));
    }
    record.want(items, ranges);
    // A Fields record's enums and flags: their names, read once
    if (record.trailer?.format === FORMAT.fields && record.trailer.tables > 0)
      record.wantFieldTables?.();
    // record.version: a read came, so the ranges of the items it brought are known now
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, Math.min(shown, readShown), root, record.version, record.trailer, selectedRow]);

  // The selection stays on screen
  const reveal = useCallback(
    (row: number) => {
      if (row < first) onTop(row);
      else if (row >= first + shown) onTop(Math.min(maxTop, row - shown + 1));
    },
    [first, shown, maxTop, onTop]
  );

  const selectRow = (r: number) => {
    let at = Math.max(0, Math.min(total - 1, r));
    let row = rowAt(root, at);
    // A comment row is never selected: the next row the way the selection goes
    const step = selectedRow !== null && r < selectedRow ? -1 : 1;
    while (row && row.comment !== undefined) {
      const next = at + step;
      if (next < 0 || next >= total) return;
      at = next;
      row = rowAt(root, at);
    }
    if (!row) return;
    onSelect(row.path);
    reveal(rowOf(root, row.path) ?? r);
  };

  const targetOf = (row: HTMLElement): ReaderTarget => {
    const anchor = rootRef.current ?? row;
    return {
      anchor,
      position: anchor === row ? undefined : rowAnchor(anchor, row),
      restoreFocus: () => rootRef.current?.focus({ preventScroll: true }),
      copyControl: row.querySelector<HTMLElement>('[data-bm-row-actions]') ?? undefined,
    };
  };
  const openRowMenu = (row: TreeRow, item: RecordItem, anchor: HTMLElement, at?: CopyMenuAt) => {
    if (row.comment === undefined) onSelect(row.path);
    if (!at) {
      const bounds = anchor.getBoundingClientRect();
      at = { x: bounds.right, y: bounds.bottom };
    }
    onRowMenu?.(row, item, at, targetOf(anchor));
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || isField(e.target) || !e.currentTarget.contains(e.target as Node))
      return;
    if (!keyFocus) setKeyFocus(true);
    const at = selectedRow ?? first;
    const row = rowAt(root, at);
    const item = row ? record.item(row.item) : undefined;
    const anchor =
      e.currentTarget.querySelector<HTMLElement>(`[data-bm-tree-row="${at}"]`) ?? e.currentTarget;
    if (row && item && onRowMenu && isShortcut(e, 'menu.open')) {
      e.preventDefault();
      e.stopPropagation();
      openRowMenu(row, item, anchor);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && letterOf(e) === 'c') {
      if (selectedRow !== null && row && item && anchor) onCopy?.(row, item, targetOf(anchor));
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    let handled = true;
    switch (e.key) {
      case 'ArrowDown':
        selectRow(selectedRow === null ? first : at + 1);
        break;
      case 'ArrowUp':
        selectRow(selectedRow === null ? first : at - 1);
        break;
      case 'PageDown':
        selectRow(at + shown);
        break;
      case 'PageUp':
        selectRow(at - shown);
        break;
      case 'Home':
        selectRow(0);
        break;
      case 'End':
        selectRow(total - 1);
        break;
      case 'ArrowRight':
        if (row && item && isContainer(item) && item.count > 0) {
          if (!row.open) onToggle(row, item, true);
          else selectRow(at + 1);
        }
        break;
      case 'ArrowLeft':
        if (row && item && row.open && row.path.length > 0) onToggle(row, item, false);
        else if (row && row.path.length > 0) {
          const up = rowOf(root, row.path.slice(0, -1));
          if (up !== null) selectRow(up);
        }
        break;
      default:
        handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // The wheel scrolls rows, never the sheet
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const by = Math.round(e.deltaY / TREE_ROW_HEIGHT) || Math.sign(e.deltaY) * 1;
      onTop(Math.max(0, Math.min(maxTop, first + by * (e.deltaMode === 1 ? TREE_ROW_HEIGHT : 1))));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [first, maxTop, onTop]);

  // The scrollbar: the thumb's share is the rows shown of all of them
  const trackH = height;
  const thumbH = total > shown ? Math.max(18, (shown / total) * trackH) : trackH;
  const thumbTop = maxTop > 0 ? (first / maxTop) * (trackH - thumbH) : 0;
  const onTrackDown = (e: React.MouseEvent) => {
    const win = ownerWindowOf(e.currentTarget as Node);
    e.preventDefault();
    e.stopPropagation();
    const track = trackRef.current;
    if (!track || maxTop === 0) return;
    const rect = track.getBoundingClientRect();
    const scale = rect.height / trackH || 1;
    const onThumb = (e.target as HTMLElement).dataset.thumb === '1';
    const grab = onThumb ? (e.clientY - rect.top) / scale - thumbTop : thumbH / 2;
    const move = (y: number) => {
      const at = (y - rect.top) / scale - grab;
      const ratio = Math.max(0, Math.min(1, at / Math.max(1, trackH - thumbH)));
      onTop(Math.round(ratio * maxTop));
    };
    move(e.clientY);
    const uncover = coverForDrag(track, 'default');
    const mm = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return up();
      move(ev.clientY);
    };
    const up = () => {
      uncover();
      win.removeEventListener('mousemove', mm);
      win.removeEventListener('mouseup', up);
    };
    win.addEventListener('mousemove', mm);
    win.addEventListener('mouseup', up);
  };

  return (
    <div
      ref={rootRef}
      className={styles.root}
      style={{ width, height }}
      tabIndex={0}
      title={undefined}
      onKeyDown={onKeyDown}
      onBlur={() => setKeyFocus(false)}
      onMouseDown={e => {
        e.stopPropagation();
        setKeyFocus(false);
        rootRef.current?.focus({ preventScroll: true });
      }}
      data-bm-tree-view
    >
      <div className={styles.rows}>
        {children}
        {rows.map((row, i) => {
          const r = first + i;
          if (row.comment !== undefined) {
            return (
              <CommentRow
                key={row.path.join('/')}
                row={row}
                index={r}
                record={record}
                onMenu={onRowMenu && ((item, anchor, at) => openRowMenu(row, item, anchor, at))}
              />
            );
          }
          const item = record.item(row.item);
          const isSel = selectedRow === r;
          const pathKey = row.path.join('/');
          return (
            <div
              data-node-control
              key={pathKey || '$'}
              className={cc([
                styles.row,
                isSel && styles.selected,
                pinned?.(row.path) && styles.pinned,
                item && matched?.(item) && styles.matched,
                dropRow === r && styles.dropTarget,
              ])}
              style={{ paddingLeft: 6 + row.depth * INDENT }}
              data-bm-tree-row={r}
              data-bm-tree-path={pathKey}
              data-bm-tree-matched={item && matched?.(item) ? '' : undefined}
              onMouseDown={() => onSelect(row.path)}
              onContextMenu={e => {
                e.preventDefault();
                e.stopPropagation();
                if (!item || !onRowMenu) return;
                rootRef.current?.focus({ preventScroll: true });
                openRowMenu(row, item, e.currentTarget, { x: e.clientX, y: e.clientY });
              }}
              onDragOver={e => {
                if (!onDropPin || !e.dataTransfer.types.includes(PIN_DRAG)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropRow !== r) setDropRow(r);
              }}
              onDragLeave={() => setDropRow(d => (d === r ? null : d))}
              onDrop={e => {
                setDropRow(null);
                const pin = e.dataTransfer.getData(PIN_DRAG);
                if (!onDropPin || !pin) return;
                e.preventDefault();
                onDropPin(pin, row);
              }}
              onDoubleClick={() => {
                if (item && isContainer(item) && item.count > 0) onToggle(row, item, !row.open);
              }}
            >
              <RowContent
                row={row}
                item={item}
                record={record}
                onToggle={onToggle}
                focused={isSel && keyFocus}
              />
              {onPin && item && !isComplexKey(item) && (
                <button
                  type="button"
                  className={styles.pin}
                  aria-label="pin"
                  onMouseDown={e => e.stopPropagation()}
                  onClick={e => {
                    e.stopPropagation();
                    onPin(row, item);
                  }}
                  data-bm-tree-pin={pathKey}
                >
                  <LuPin />
                </button>
              )}
              {onRowMenu && item && (
                <RowActions
                  tabIndex={r === actionRow ? 0 : -1}
                  onClick={e => {
                    const button = e.currentTarget;
                    const anchor = button.parentElement ?? button;
                    const { right, bottom } = button.getBoundingClientRect();
                    openRowMenu(row, item, anchor, { x: right, y: bottom, trigger: button });
                  }}
                />
              )}
            </div>
          );
        })}
      </div>
      {total > shown && (
        <div data-node-control ref={trackRef} className={styles.track} onMouseDown={onTrackDown}>
          <div
            className={styles.thumb}
            data-thumb="1"
            style={{ top: thumbTop, height: thumbH }}
            title={t('tools.bitsmixer.nodes.tree.keys')}
          />
        </div>
      )}
    </div>
  );
}

export const TreeView = memo(TreeViewComponent);

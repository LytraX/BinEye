/**
 * The Tree monitor's view (UI.md, "The Tree monitor"): the rows on screen, from the open
 * containers (`tree-rows.ts`) and the record's reads (`use-record.ts`). Only the rows shown are
 * drawn; the scrollbar is the view's own (a row index, not a tall element), so a million rows
 * scroll as a hundred do.
 *
 * - **A row:** the fold, the name (an object's member) or the index (an array's item), and the
 *   value: a string's start, a number's text, true, false, null, or a container's count.
 * - **Keys** (the view has the focus once clicked): Up and Down move the selection, Left folds (or
 *   goes to the parent), Right unfolds (or goes to the first child), Home and End, Page Up and Page
 *   Down. The selection stays on screen. Ctrl+C (Cmd+C) copies the selected row's value; a
 *   right-click opens its copy menu (task 120 fix 1).
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronRight, LuPin } from 'react-icons/lu';
import cc from 'classcat';
import {
  FLAG,
  isContainer,
  keyRange,
  unescapeJson,
  type RecordItem,
} from '@shared/bitsmixer/record/record';
import { rowAt, rowOf, type OpenNode, type TreeRow } from './tree-rows';
import type { RecordView } from './use-record';
import { PIN_DRAG } from './pin-drag';
import styles from './tree-view.module.scss';

export const TREE_ROW_HEIGHT = 20;
const PAD_TOP = 3;
const INDENT = 14;
/** The bytes a row reads of a name, and of a value's start */
const KEY_READ = 256;
const VALUE_READ = 120;

export function treeRowsFor(height: number): number {
  return Math.max(1, Math.floor((height - PAD_TOP) / TREE_ROW_HEIGHT));
}

/** What a row shows of a scalar: its text, cut to the bytes read */
export function previewOf(item: RecordItem, bytes: Uint8Array | undefined): string | null {
  switch (item.kind) {
    case 'null':
    case 'true':
    case 'false':
      return item.kind;
    case 'number':
      return bytes ? new TextDecoder().decode(bytes) + (item.length > VALUE_READ ? '…' : '') : null;
    case 'string': {
      if (!bytes) return null;
      const whole = item.length <= VALUE_READ;
      // Control characters drawn visibly: a line break, a tab, a carriage return, others a dot
      let text = '';
      for (const ch of unescapeJson(bytes, whole)) {
        const c = ch.charCodeAt(0);
        text +=
          c >= 0x20 ? ch : (({ 10: '⏎', 9: '→', 13: '␍' } as Record<number, string>)[c] ?? '·');
      }
      return `"${text}${whole ? '"' : '…'}`;
    }
    default:
      return null;
  }
}

/** The byte ranges a row needs: its name, and a scalar's start */
export function rangesOf(item: RecordItem): { offset: number; length: number }[] {
  const out: { offset: number; length: number }[] = [];
  const key = keyRange(item);
  if (key) out.push({ offset: key.offset, length: Math.min(key.length, KEY_READ) });
  if (item.kind === 'string' || item.kind === 'number') {
    out.push({ offset: item.offset, length: Math.min(item.length, VALUE_READ) });
  }
  return out;
}

/** A member's name from its bytes (cut at KEY_READ) */
export function keyOf(item: RecordItem, record: RecordView): string | null {
  const key = keyRange(item);
  if (!key) return null;
  const n = Math.min(key.length, KEY_READ);
  const b = record.bytes(key.offset, n);
  if (!b) return null;
  return unescapeJson(b, n === key.length) + (n < key.length ? '…' : '');
}

export interface TreeViewProps {
  width: number;
  height: number;
  record: RecordView;
  root: OpenNode;
  top: number;
  selected: readonly number[] | null;
  /** Whether a row (its path of positions) is pinned: the tree marks it */
  pinned?: (path: readonly number[]) => boolean;
  /** Whether a row's item is a match of the Query whose field has the focus (task 121) */
  matched?: (item: RecordItem) => boolean;
  onTop: (top: number) => void;
  onSelect: (path: number[]) => void;
  onToggle: (row: TreeRow, item: RecordItem, open: boolean) => void;
  /** The row's pin button (Pins); absent: no button */
  onPin?: (row: TreeRow, item: RecordItem) => void;
  /** A pin dragged onto a row (Pins: retargeting): its id, and the row */
  onDropPin?: (pin: string, row: TreeRow) => void;
  /** Ctrl+C (Cmd+C) on the selected row: copy its value */
  onCopy?: (row: TreeRow, item: RecordItem) => void;
  /** A right-click on a row (selected first): its copy menu, at the pointer */
  onRowMenu?: (row: TreeRow, item: RecordItem, at: { x: number; y: number }) => void;
  /** Extra rows over the tree's: the missing pins (Pins) */
  children?: React.ReactNode;
}

function TreeViewComponent({
  width,
  height,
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

  // What the rows on screen need: their items, their parents' (a path's names), their bytes
  useEffect(() => {
    const items = rows.map(r => r.item);
    const ranges: { offset: number; length: number }[] = [];
    for (const r of rows) {
      const it = record.item(r.item);
      if (it) ranges.push(...rangesOf(it));
    }
    record.want(items, ranges);
    // record.version: a read came, so the ranges of the items it brought are known now
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, shown, root, record.version, record.trailer]);

  const selectedRow = selected ? rowOf(root, selected) : null;

  // The selection stays on screen
  const reveal = useCallback(
    (row: number) => {
      if (row < first) onTop(row);
      else if (row >= first + shown) onTop(Math.min(maxTop, row - shown + 1));
    },
    [first, shown, maxTop, onTop]
  );

  const selectRow = (r: number) => {
    const row = rowAt(root, Math.max(0, Math.min(total - 1, r)));
    if (!row) return;
    onSelect(row.path);
    reveal(rowOf(root, row.path) ?? r);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = selectedRow ?? first;
    const row = rowAt(root, at);
    const item = row ? record.item(row.item) : undefined;
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'c') {
      if (selectedRow !== null && row && item) onCopy?.(row, item);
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
    const mm = (ev: MouseEvent) => move(ev.clientY);
    const up = () => {
      window.removeEventListener('mousemove', mm);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', mm);
    window.addEventListener('mouseup', up);
  };

  return (
    <div
      ref={rootRef}
      className={styles.root}
      style={{ width, height }}
      tabIndex={0}
      title={undefined}
      onKeyDown={onKeyDown}
      onMouseDown={e => {
        e.stopPropagation();
        rootRef.current?.focus({ preventScroll: true });
      }}
      data-bm-tree-view
    >
      <div className={styles.rows}>
        {children}
        {rows.map((row, i) => {
          const r = first + i;
          const item = record.item(row.item);
          const isSel = selectedRow === r;
          const pathKey = row.path.join('/');
          return (
            <div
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
                onSelect(row.path);
                rootRef.current?.focus({ preventScroll: true });
                onRowMenu(row, item, { x: e.clientX, y: e.clientY });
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
              <RowContent row={row} item={item} record={record} onToggle={onToggle} />
              {onPin && item && (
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
            </div>
          );
        })}
      </div>
      {total > shown && (
        <div ref={trackRef} className={styles.track} onMouseDown={onTrackDown}>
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

function RowContent({
  row,
  item,
  record,
  onToggle,
}: {
  row: TreeRow;
  item: RecordItem | undefined;
  record: RecordView;
  onToggle: TreeViewProps['onToggle'];
}) {
  const { t } = useTranslation();
  if (!item) {
    return <span className={styles.loading}>{t('tools.bitsmixer.nodes.tree.row')}</span>;
  }
  const container = isContainer(item);
  const k = row.path.length ? row.path[row.path.length - 1] : -1;
  const name = row.path.length === 0 ? '$' : keyOf(item, record);
  const preview = previewOf(
    item,
    item.kind === 'string' || item.kind === 'number'
      ? record.bytes(item.offset, Math.min(item.length, VALUE_READ))
      : undefined
  );
  const shadowed = (item.flags & FLAG.dupShadowed) !== 0;
  return (
    <>
      {container && item.count > 0 ? (
        <span
          className={styles.fold}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => {
            e.stopPropagation();
            onToggle(row, item, !row.open);
          }}
        >
          {row.open ? <LuChevronDown /> : <LuChevronRight />}
        </span>
      ) : (
        <span className={styles.leaf} />
      )}
      {row.path.length === 0 ? (
        <span className={styles.index}>$</span>
      ) : item.keyLength > 0 ? (
        <span
          className={cc([styles.key, shadowed && styles.shadowed])}
          title={shadowed ? t('tools.bitsmixer.nodes.tree.duplicate') : undefined}
        >
          {name ?? '…'}
        </span>
      ) : (
        <span className={styles.index}>{k}</span>
      )}
      {row.path.length > 0 && <span className={styles.colon}>:</span>}
      {container ? (
        <span className={cc([styles.value, styles.container])}>
          {item.kind === 'object' ? '{ ' : '[ '}
          {item.kind === 'object'
            ? t('tools.bitsmixer.nodes.tree.members', { count: item.count })
            : t('tools.bitsmixer.nodes.tree.itemsCount', { count: item.count })}
          {item.kind === 'object' ? ' }' : ' ]'}
        </span>
      ) : (
        <span
          className={cc([
            styles.value,
            item.kind === 'string'
              ? styles.string
              : item.kind === 'number'
                ? styles.number
                : styles.literal,
          ])}
          data-bm-tree-value
        >
          {preview ?? '…'}
        </span>
      )}
      {(item.flags & FLAG.loneSurrogate) !== 0 && (
        <span className={styles.mark} title={t('tools.bitsmixer.nodes.tree.loneSurrogate')}>
          U+FFFD
        </span>
      )}
    </>
  );
}

export const TreeView = memo(TreeViewComponent);

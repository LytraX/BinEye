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
 *   right-click opens its copy menu.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuChevronRight, LuPin } from 'react-icons/lu';
import cc from 'classcat';
import { CutHint } from '@ui/controls/hint-tooltip';
import { rowAnchor } from '@ui/popover/row-anchor';
import {
  dateKind,
  FLAG,
  FORMAT,
  HTML_STYLE,
  isComplexKey,
  isComputedField,
  isContainer,
  isMarkup,
  keyRange,
  keyTextOf,
  numberJsonOf,
  sourceText,
  STYLE,
  textOf,
  XML_STYLE,
  type RecordItem,
} from '@shared/tools/bitsmixer/record/record';
import { xmlItemText } from '@shared/tools/bitsmixer/record/xml-text';
import { htmlKeyText, htmlNamespace } from '@shared/tools/bitsmixer/record/html-text';
import {
  FIELD_STYLE,
  fieldBitCount,
  fieldBitShift,
  FIELD_TYPE,
  fieldInteger,
  fieldIntegerWords,
  fieldNonFiniteText,
  fieldType,
  fieldWidth,
  isIntegerField,
  type FieldTable,
} from '@shared/tools/bitsmixer/record/fields-text';
import { rowAt, rowOf, type OpenNode, type TreeRow } from './tree-rows';
import type { RecordView } from './use-record';
import { PIN_DRAG } from './pin-drag';
import { RowActions } from './row-actions';
import type { CopyMenuAt } from './copy-menu';
import { isTyping } from '../sheets/bitsmixer-sheet/sheet-keys';
import type { ReaderTarget } from './row-reader';
import styles from './tree-view.module.scss';
import { ownerWindowOf } from '@ui/owner-window';

export const TREE_ROW_HEIGHT = 20;
const PAD_TOP = 3;
const INDENT = 14;
/** The bytes a row reads of a name, and of a value's start */
const KEY_READ = 256;
const VALUE_READ = 120;

/** A YAML item's style; 0 for the other formats, whose style bits mean other things */
const yamlStyle = (item: RecordItem) => (item.format === FORMAT.yaml ? item.style : 0);
/** The bytes before a YAML value a row reads for its tag and anchor (`!tag &name value`) */
const PROPS_READ = 96;

/** A string drawn on one line: a line break, a tab, a carriage return visibly, others a dot */
function oneLine(s: string): string {
  let text = '';
  for (const ch of s) {
    const c = ch.charCodeAt(0);
    text += c >= 0x20 ? ch : (({ 10: '⏎', 9: '→', 13: '␍' } as Record<number, string>)[c] ?? '·');
  }
  return text;
}

/** Where a value's bytes start, a YAML alias's own (`*name`) for an alias */
function valueStart(item: RecordItem): number {
  return item.alias ? item.alias.offset : item.offset;
}

/**
 * A YAML value's tag and anchor, read back from the bytes before it: the record flags
 * them; the words are the ones written just before the value (`!tag &name value`, either order).
 * Null where they can't be read so (a comment between): the row shows a chip without its text
 */
export function propsOf(
  item: RecordItem,
  record: { bytes(offset: number, n: number): Uint8Array | undefined }
): { tag: string | null; anchor: string | null } | null {
  if ((yamlStyle(item) & (STYLE.tagged | STYLE.anchored)) === 0) return null;
  const start = valueStart(item);
  const from = Math.max(0, start - PROPS_READ);
  const b = record.bytes(from, start - from);
  const out = { tag: null as string | null, anchor: null as string | null };
  if (!b) return out;
  const before = new TextDecoder().decode(b);
  let i = before.length;
  for (let k = 0; k < 2; k++) {
    while (i > 0 && /\s/.test(before[i - 1])) i--;
    const end = i;
    while (i > 0 && !/\s/.test(before[i - 1])) i--;
    const word = before.slice(i, end);
    if (word.startsWith('!') && !out.tag) out.tag = word;
    else if (word.startsWith('&') && !out.anchor) out.anchor = word;
    else break;
  }
  return out;
}

export function treeRowsFor(height: number): number {
  return Math.max(1, Math.floor((height - PAD_TOP) / TREE_ROW_HEIGHT));
}

export function treeContainerText(
  item: RecordItem,
  t: ReturnType<typeof useTranslation>['t']
): string {
  return item.kind === 'object'
    ? `{ ${t('tools.bitsmixer.nodes.tree.members', { count: item.count })} }`
    : `[ ${t('tools.bitsmixer.nodes.tree.itemsCount', { count: item.count })} ]`;
}

/**
 * What a row shows of a scalar: its text, cut to the bytes read. `tables`: a Fields record's enum
 * and flags tables, once read
 */
export function previewOf(
  item: RecordItem,
  bytes: Uint8Array | undefined,
  tables?: readonly FieldTable[] | null
): string | null {
  if (item.format === FORMAT.fields) return fieldPreviewOf(item, bytes, tables);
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
      const text = oneLine(textOf(item, bytes, whole));
      // A TOML date-time is drawn as one: its text, no quotes (a P-list's date and data too);
      // cut short, it ends with an ellipsis as a cut string does
      if (dateKind(item)) return whole ? text : text + '…';
      return `"${text}${whole ? '"' : '…'}`;
    }
    default:
      return null;
  }
}

/**
 * A Fields record's scalar (Read PQ key's, Read format's): an integer as `6592 (0x19c0)`, through
 * its enum or flags when it has one (`0x8 (deflate)`, `0x22 (a | b)`); a float's value; text in
 * quotes, plain bytes in hex, each cut to the bytes read
 */
function fieldPreviewOf(
  item: RecordItem,
  bytes: Uint8Array | undefined,
  tables?: readonly FieldTable[] | null
): string | null {
  if (!bytes) return null;
  const whole = item.length <= VALUE_READ;
  const type = fieldType(item.style);
  if (item.kind === 'number' && isIntegerField(type)) {
    // A table not read yet: its value's hex alone, its names when they're here
    const table = !item.table ? null : tables ? (tables[item.table - 1] ?? null) : undefined;
    return fieldIntegerWords(fieldInteger(item.style, bytes), fieldWidth(type), table);
  }
  if (item.kind === 'number')
    return numberJsonOf(item, bytes) ?? fieldNonFiniteText(item.style, bytes);
  if (item.kind !== 'string') return item.kind;
  const text = textOf(item, bytes, whole);
  if (fieldType(item.style) === FIELD_TYPE.bytes) return whole ? text : text + '…';
  return `"${oneLine(text)}${whole ? '"' : '…'}`;
}

/**
 * A Fields record's row: where its bytes are in the input, `0x1a0 · 1,152 B`; a bit field's bits
 * of them too, counted from the lowest of their integer, `0x1a4 · 2 B · bits 4–15`
 */
export function fieldRangeText(item: RecordItem): string {
  const range = `0x${item.offset.toString(16)} · ${item.length.toLocaleString('en-US')} B`;
  if (!(item.style & FIELD_STYLE.bits)) return range;
  const shift = fieldBitShift(item.style);
  const count = fieldBitCount(item.style);
  return count === 1 ? `${range} · bit ${shift}` : `${range} · bits ${shift}–${shift + count - 1}`;
}

/** An XML row's words: what it shows of its node, read from its first bytes */
export function xmlPreviewOf(item: RecordItem, bytes: Uint8Array | undefined): string | null {
  if (!bytes) return null;
  const whole = item.length <= VALUE_READ;
  const raw = sourceText(item, bytes);
  const cut = whole ? '' : '…';
  switch (item.kind) {
    case 'element': {
      // Its start tag, on one line (its white space as one space)
      const end = raw.indexOf('>');
      return (end >= 0 ? raw.slice(0, end + 1) : raw + '…').replace(/\s+/g, ' ');
    }
    case 'attribute':
      return `"${oneLine(textOf(item, bytes, whole))}${whole ? '"' : '…'}`;
    case 'text':
    case 'cdata': {
      const t = oneLine(textOf(item, bytes, whole));
      // Quoted where white space at an end would be lost
      return /^\s|\s$/.test(textOf(item, bytes, whole)) || t === ''
        ? `"${t}${whole ? '"' : '…'}`
        : t + cut;
    }
    case 'comment':
    case 'pi':
    case 'doctype':
      return oneLine(raw) + cut;
    default:
      return previewOf(item, bytes);
  }
}

/**
 * A leaf element's text, shown beside its tag (`<version> 1.4.2`): what's between its start tag and
 * its end tag, when that's text only (no child element, comment or CDATA) and its bytes are read;
 * null otherwise
 */
export function xmlLeafText(item: RecordItem, bytes: Uint8Array | undefined): string | null {
  if (!bytes || item.kind !== 'element' || item.count - item.attrs !== 1) return null;
  const raw = sourceText(item, bytes);
  const start = raw.indexOf('>');
  if (start < 0 || raw[start - 1] === '/') return null;
  const rest = raw.slice(start + 1);
  const lt = rest.indexOf('<');
  const whole = lt >= 0 && rest.startsWith('</', lt);
  if (lt >= 0 && !whole) return null;
  const inner = lt >= 0 ? rest.slice(0, lt) : rest;
  const text = xmlItemText('text', 0, inner.includes('&') || inner.includes('\r') ? 4 : 0, inner);
  return oneLine(text.trim()) + (whole ? '' : '…');
}

/**
 * An HTML element's text beside its tag: its only child's, when that's a text where the
 * element's bytes are (a text the parser moved elsewhere, foster-parented out of a table, isn't
 * the element's); null until that child is read
 */
function htmlChildText(item: RecordItem, record: RecordView): string | null {
  if (item.kind !== 'element' || item.count - item.attrs !== 1) return null;
  const child = record.item(item.first + item.attrs);
  if (!child || child.kind !== 'text' || child.style & HTML_STYLE.moved) return null;
  const n = Math.min(child.length, VALUE_READ);
  const b = record.bytes(child.offset, n);
  if (!b) return null;
  return oneLine(textOf(child, b, n === child.length).trim()) + (n < child.length ? '…' : '');
}

/** The byte ranges a row needs: its name, a scalar's start, an alias's name, a tag's words */
export function rangesOf(item: RecordItem): { offset: number; length: number }[] {
  const out: { offset: number; length: number }[] = [];
  const key = keyRange(item);
  if (key) out.push({ offset: key.offset, length: Math.min(key.length, KEY_READ) });
  if (isMarkup(item.format) && item.kind !== 'document' && (item.flags & FLAG.synthetic) === 0) {
    out.push({ offset: item.offset, length: Math.min(item.length, VALUE_READ) });
    return out;
  }
  if (item.kind === 'string' || item.kind === 'number') {
    out.push({ offset: item.offset, length: Math.min(item.length, VALUE_READ) });
  }
  if (item.alias)
    out.push({ offset: item.alias.offset, length: Math.min(item.alias.length, KEY_READ) });
  if (yamlStyle(item) & (STYLE.tagged | STYLE.anchored)) {
    const start = valueStart(item);
    out.push({ offset: Math.max(0, start - PROPS_READ), length: Math.min(start, PROPS_READ) });
  }
  return out;
}

/** A member's name from its bytes (cut at KEY_READ), read by its format and style */
export function keyOf(item: RecordItem, record: Pick<RecordView, 'bytes'>): string | null {
  // HTML's implied element: its name has no bytes
  if (item.format === FORMAT.html && item.kind === 'element' && item.style & HTML_STYLE.implied) {
    return htmlKeyText('element', item.style, '');
  }
  const key = keyRange(item);
  if (!key) return null;
  const n = Math.min(key.length, KEY_READ);
  const b = record.bytes(key.offset, n);
  if (!b) return null;
  return keyTextOf(item, b, n === key.length) + (n < key.length ? '…' : '');
}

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
    if (e.defaultPrevented || isTyping(e.target) || !e.currentTarget.contains(e.target as Node))
      return;
    if (!keyFocus) setKeyFocus(true);
    const at = selectedRow ?? first;
    const row = rowAt(root, at);
    const item = row ? record.item(row.item) : undefined;
    const anchor =
      e.currentTarget.querySelector<HTMLElement>(`[data-bm-tree-row="${at}"]`) ?? e.currentTarget;
    if (row && item && onRowMenu && ((e.shiftKey && e.key === 'F10') || e.key === 'ContextMenu')) {
      e.preventDefault();
      e.stopPropagation();
      openRowMenu(row, item, anchor);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'c') {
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
    const mm = (ev: MouseEvent) => move(ev.clientY);
    const up = () => {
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

/** How much of a comment a row reads and shows (its first line) */
const COMMENT_READ = 240;

/**
 * A comment row: the comment as written, quiet, at its place in the file. Not an item:
 * no path, no pin, no selection; its range on hover
 */
function CommentRow({
  row,
  index,
  record,
  onMenu,
}: {
  row: TreeRow;
  index: number;
  record: RecordView;
  onMenu?: (item: RecordItem, anchor: HTMLElement, at?: { x: number; y: number }) => void;
}) {
  const { t } = useTranslation();
  const c = row.comment !== undefined ? record.comments?.[row.comment] : undefined;
  const raw = c ? record.bytes(c.offset, Math.min(c.length, COMMENT_READ)) : undefined;
  let text = raw ? new TextDecoder().decode(raw) : null;
  if (text !== null) {
    const br = text.search(/[\r\n]/);
    if (br >= 0 || (c && c.length > COMMENT_READ))
      text = (br >= 0 ? text.slice(0, br) : text) + ' …';
  }
  const open = (anchor: HTMLElement, at?: { x: number; y: number }) => {
    if (!c) return;
    onMenu?.(
      {
        offset: c.offset,
        length: c.length,
        kind: 'comment',
        format: FORMAT.json,
        flags: 0,
        style: 0,
        count: 0,
        first: 0,
        keyDelta: 0,
        keyLength: 0,
        keyOffset: 0,
        attrs: 0,
      },
      anchor,
      at
    );
  };
  return (
    <div
      className={cc([styles.row, styles.commentRow])}
      style={{ paddingLeft: 6 + row.depth * INDENT }}
      data-bm-tree-row={index}
      data-bm-tree-comment={row.comment}
      title={
        c
          ? t('tools.bitsmixer.nodes.tree.commentRow', {
              size: c.length,
              offset: `0x${c.offset.toString(16).toUpperCase()}`,
            })
          : undefined
      }
      onMouseDown={e => e.preventDefault()}
      onContextMenu={e => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.closest<HTMLElement>('[data-bm-tree-view]')?.focus({ preventScroll: true });
        open(e.currentTarget, { x: e.clientX, y: e.clientY });
      }}
      onKeyDown={e => {
        if (!(e.shiftKey && e.key === 'F10') && e.key !== 'ContextMenu') return;
        e.preventDefault();
        e.stopPropagation();
        open(e.currentTarget);
      }}
    >
      <span className={styles.comment}>{text ?? t('tools.bitsmixer.nodes.tree.row')}</span>
      {onMenu && c && (
        <RowActions
          tabIndex={-1}
          onClick={e => open(e.currentTarget.parentElement ?? e.currentTarget)}
        />
      )}
    </div>
  );
}

/**
 * A row's value: it takes the room the key leaves, and gives it up first when the row is too
 * narrow, down to a readable minimum (`.value`'s width, or its own text when shorter); then the key
 * shrinks. Its text ends with "…" when cut, the whole of it on hover and on keyboard focus
 */
function TreeValue({
  className,
  focused,
  note,
  date,
  kind,
  children,
}: {
  className: string | undefined;
  focused: boolean;
  note?: string;
  date?: number;
  kind?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={styles.value}
      data-bm-tree-value
      data-bm-tree-date={date}
      data-bm-tree-kind={kind}
    >
      <span className={cc([styles.valueText, className])}>
        {children}
        <CutHint focused={focused} note={note} />
      </span>
    </span>
  );
}

function RowContent({
  row,
  item,
  record,
  onToggle,
  focused,
}: {
  row: TreeRow;
  item: RecordItem | undefined;
  record: RecordView;
  onToggle: TreeViewProps['onToggle'];
  /** The row is selected by the keys: its cut key and value show whole */
  focused: boolean;
}) {
  const { t } = useTranslation();
  if (!item) {
    return <span className={styles.loading}>{t('tools.bitsmixer.nodes.tree.row')}</span>;
  }
  if (isMarkup(item.format)) {
    return (
      <XmlRowContent row={row} item={item} record={record} onToggle={onToggle} focused={focused} />
    );
  }
  const container = isContainer(item);
  const k = row.path.length ? row.path[row.path.length - 1] : -1;
  const name = row.path.length === 0 ? '$' : keyOf(item, record);
  const preview = previewOf(
    item,
    item.kind === 'string' || item.kind === 'number'
      ? record.bytes(item.offset, Math.min(item.length, VALUE_READ))
      : undefined,
    record.fieldTables
  );
  const shadowed = (item.flags & FLAG.dupShadowed) !== 0;
  const complex = isComplexKey(item);
  const date = dateKind(item);
  const props = propsOf(item, record);
  const aliasBytes = item.alias
    ? record.bytes(item.alias.offset, Math.min(item.alias.length, KEY_READ))
    : undefined;
  const aliasName = aliasBytes ? new TextDecoder().decode(aliasBytes) : item.alias ? '*…' : null;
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
          className={cc([styles.key, shadowed && styles.shadowed, complex && styles.complexKey])}
          data-bm-tree-key
          data-bm-tree-complex={complex ? '' : undefined}
        >
          {name === null ? '…' : complex ? oneLine(name) : name}
          <CutHint
            focused={focused}
            note={
              complex
                ? t('tools.bitsmixer.nodes.tree.complexKey')
                : shadowed
                  ? t('tools.bitsmixer.nodes.tree.duplicate')
                  : undefined
            }
          />
        </span>
      ) : (
        <span className={styles.index}>{k}</span>
      )}
      {row.path.length > 0 && <span className={styles.colon}>:</span>}
      {props?.tag !== undefined && (yamlStyle(item) & STYLE.tagged) !== 0 && (
        <span className={styles.chip} title={t('tools.bitsmixer.nodes.tree.tag')} data-bm-tree-tag>
          {props.tag ?? '!'}
        </span>
      )}
      {props?.anchor !== undefined && (yamlStyle(item) & STYLE.anchored) !== 0 && !item.alias && (
        <span className={styles.chip} title={t('tools.bitsmixer.nodes.tree.anchor')}>
          {props.anchor ?? '&'}
        </span>
      )}
      {aliasName !== null && (
        <>
          <span
            className={styles.alias}
            title={t('tools.bitsmixer.nodes.tree.alias')}
            data-bm-tree-alias
          >
            {aliasName}
          </span>
          <span className={styles.aliasArrow}>→</span>
        </>
      )}
      {container ? (
        <TreeValue className={styles.container} focused={focused}>
          {treeContainerText(item, t)}
        </TreeValue>
      ) : (
        <TreeValue
          className={
            date
              ? styles.date
              : item.kind === 'string'
                ? styles.string
                : item.kind === 'number'
                  ? styles.number
                  : styles.literal
          }
          focused={focused}
          note={
            date
              ? item.format === FORMAT.plist
                ? t(
                    `tools.bitsmixer.nodes.tree.plistKind.${date}` as 'tools.bitsmixer.nodes.tree.plistKind.1'
                  )
                : t(
                    `tools.bitsmixer.nodes.tree.date.${date}` as 'tools.bitsmixer.nodes.tree.date.1'
                  )
              : undefined
          }
          date={date || undefined}
        >
          {preview ?? '…'}
        </TreeValue>
      )}
      {(item.flags & FLAG.loneSurrogate) !== 0 && (
        <span className={styles.mark} title={t('tools.bitsmixer.nodes.tree.loneSurrogate')}>
          U+FFFD
        </span>
      )}
      {/* A query's list of matches has no bytes of its own: no range */}
      {item.format === FORMAT.fields &&
        (item.flags & FLAG.synthetic) === 0 &&
        (isComputedField(item) ? (
          <span
            className={cc([styles.chip, styles.computed])}
            title={t('tools.bitsmixer.nodes.tree.computedNote')}
            data-bm-tree-computed
          >
            {t('tools.bitsmixer.nodes.tree.computed')}
          </span>
        ) : (
          <span
            className={cc([
              styles.range,
              (item.style & FIELD_STYLE.partial) !== 0 && styles.partialRange,
            ])}
            title={
              (item.style & FIELD_STYLE.bits) !== 0
                ? t('tools.bitsmixer.nodes.tree.fieldBits', {
                    offset: item.offset.toLocaleString('en-US'),
                    length: item.length.toLocaleString('en-US'),
                    count: fieldBitCount(item.style),
                    shift: fieldBitShift(item.style),
                  })
                : t('tools.bitsmixer.nodes.tree.fieldRange', {
                    offset: item.offset.toLocaleString('en-US'),
                    length: item.length.toLocaleString('en-US'),
                  })
            }
            data-bm-tree-range
          >
            {fieldRangeText(item)}
          </span>
        ))}
    </>
  );
}

/** An XML row (UI.md, "XML in the Tree view") */
function XmlRowContent({
  row,
  item,
  record,
  onToggle,
  focused,
}: {
  row: TreeRow;
  item: RecordItem;
  record: RecordView;
  onToggle: TreeViewProps['onToggle'];
  focused: boolean;
}) {
  const { t } = useTranslation();
  const container = isContainer(item);
  const root = row.path.length === 0;
  const synthetic = (item.flags & FLAG.synthetic) !== 0;
  const bytes =
    item.kind === 'document' || synthetic
      ? undefined
      : record.bytes(item.offset, Math.min(item.length, VALUE_READ));
  const html = item.format === FORMAT.html;
  const implied = html && item.kind === 'element' && (item.style & HTML_STYLE.implied) !== 0;
  const preview = implied ? `<${keyOf(item, record) ?? ''}>` : xmlPreviewOf(item, bytes);
  const leaf = html ? htmlChildText(item, record) : xmlLeafText(item, bytes);
  const foreign = html && item.kind === 'element' ? htmlNamespace(item.style) : 0;
  const quiet = item.kind === 'comment' || item.kind === 'pi' || item.kind === 'doctype';
  const name = item.kind === 'attribute' ? keyOf(item, record) : null;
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
      {item.kind === 'document' || (root && synthetic) ? (
        <>
          <span className={styles.index}>/</span>
          <TreeValue className={styles.container} focused={focused}>
            {synthetic
              ? t('tools.bitsmixer.nodes.tree.itemsCount', { count: item.count })
              : t('tools.bitsmixer.nodes.tree.xml.document')}
          </TreeValue>
        </>
      ) : item.kind === 'attribute' ? (
        <>
          <span className={styles.key} data-bm-tree-key data-bm-tree-attr>
            @{name ?? '…'}
            <CutHint
              focused={focused}
              note={
                item.style & XML_STYLE.defaulted
                  ? t('tools.bitsmixer.nodes.tree.xml.defaulted')
                  : undefined
              }
            />
          </span>
          <span className={styles.colon}>=</span>
          <TreeValue className={styles.string} focused={focused}>
            {preview ?? '…'}
          </TreeValue>
        </>
      ) : (
        <>
          {item.kind === 'cdata' && (
            <span
              className={styles.chip}
              title={t('tools.bitsmixer.nodes.tree.xml.cdata')}
              data-bm-tree-cdata
            >
              CDATA
            </span>
          )}
          <TreeValue
            className={
              item.kind === 'element'
                ? styles.tag
                : quiet
                  ? styles.quiet
                  : item.kind === 'number'
                    ? styles.number
                    : item.kind === 'true' || item.kind === 'false'
                      ? styles.literal
                      : styles.string
            }
            focused={focused}
            note={
              quiet
                ? t(`tools.bitsmixer.nodes.tree.xml.${item.kind as 'comment' | 'pi' | 'doctype'}`)
                : undefined
            }
            kind={item.kind}
          >
            {preview ?? '…'}
            {leaf !== null && <span className={styles.string}> {leaf}</span>}
          </TreeValue>
          {html && <HtmlMarks item={item} foreign={foreign} />}
        </>
      )}
    </>
  );
}

/**
 * An HTML row's marks: an implied element, a moved node, a copy the parser made, an
 * element in SVG or MathML; quiet chips with their hover
 */
function HtmlMarks({ item, foreign }: { item: RecordItem; foreign: number }) {
  const { t } = useTranslation();
  const marks: { key: string; label: string; hint: string }[] = [];
  if (item.style & HTML_STYLE.implied) {
    marks.push({
      key: 'implied',
      label: t('tools.bitsmixer.nodes.tree.html.implied'),
      hint: t('tools.bitsmixer.nodes.tree.html.impliedHint'),
    });
  }
  if (item.style & HTML_STYLE.moved) {
    marks.push({
      key: 'moved',
      label: t('tools.bitsmixer.nodes.tree.html.moved'),
      hint: t('tools.bitsmixer.nodes.tree.html.movedHint'),
    });
  }
  if (item.style & HTML_STYLE.copy) {
    marks.push({
      key: 'copy',
      label: t('tools.bitsmixer.nodes.tree.html.copy'),
      hint: t('tools.bitsmixer.nodes.tree.html.copyHint'),
    });
  }
  if (foreign) {
    const ns = t(`tools.bitsmixer.nodes.tree.html.${foreign === 1 ? 'svg' : 'math'}`);
    marks.push({
      key: 'ns',
      label: ns,
      hint: t('tools.bitsmixer.nodes.tree.html.foreign', { ns }),
    });
  }
  return (
    <>
      {marks.map(m => (
        <span
          key={m.key}
          className={cc([styles.chip, styles.mark])}
          title={m.hint}
          data-bm-tree-mark={m.key}
        >
          {m.label}
        </span>
      ))}
    </>
  );
}

export const TreeView = memo(TreeViewComponent);

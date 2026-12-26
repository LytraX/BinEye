/**
 * The Input node's hex editor (UI.md, "The Input node's editor"): the hex view's rows (offset,
 * hex, text, drawn by the same renderer), edited in place. The keys go to a hidden textarea under
 * the caret, which also takes the clipboard and an IME's text; the canvas draws the caret and the
 * selection in both columns. The field grows with the value up to `maxHeight`, then scrolls; with
 * `fill` it is that high whatever the value, the rows whole and the rest of it ground.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { encodingOf, type EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import { useThemeMode } from '@ui/theme-mode';
import { coverForDrag } from '@ui/drag-cover';
import { ownerWindowOf } from '@ui/owner-window';
import { onOwnWheel } from '@ui/own-wheel';
import {
  drawHexRows,
  hexCharWidth,
  hexHitTest,
  HEX_FONT,
  type DrawnRow,
  type HexRowsSpec,
} from '@/bitsmixer/features/hex/hex-render';
import { PAD_X, ROW_HEIGHT, SCROLLBAR_WIDTH } from '@shared/tools/bitsmixer/hex-layout';
import {
  editorDigits,
  FIELD_PAD_TOP,
  hexFieldLayout,
} from '@shared/tools/bitsmixer/input-field-layout';
import { clampFirstRow, rowForThumb, thumbOf } from '@/bitsmixer/features/hex/hex-windows';
import {
  backspace,
  deleteForward,
  dragTo,
  dropHalf,
  hexDigit,
  INITIAL_EDIT,
  move,
  paste,
  place,
  selectAll,
  selection,
  toggleInsert,
  typeBytes,
  typeNibble,
  type EditState,
  type Move,
} from './hex-edit-model';
import { hexCopyText, parseHexPaste } from '@shared/tools/bitsmixer/hex-paste';
import type { InputBytes } from './use-input-bytes';
import styles from './input-editor.module.scss';
import { letterOf } from '@shared/shortcuts/shortcuts';

/** The font's character width in CSS px (measured once): the hex renderer's */
const charWidth = hexCharWidth;

/** The pasted-not-hex hint is said once a session */
let pasteHintShown = false;

type HexCanvas = HTMLCanvasElement & { bmRows?: DrawnRow[] };

export interface HexEditorProps {
  value: InputBytes;
  encoding: EncodingId;
  width: number;
  maxHeight: number;
  fill?: boolean;
  /** The fewest bytes a row, where it's too narrow for more */
  narrowest?: 4 | 8;
  /** Shown, selected and copied, never changed */
  readOnly?: boolean;
  /** Shown in an empty field */
  placeholder: string;
  /** The editing state, kept by the field so Text and Hex agree on nothing but focus */
  editing: boolean;
  onEditing: (editing: boolean) => void;
  /** Escape: the field takes the focus back */
  onLeave: () => void;
  /** A line under the field for a moment (the paste hint) */
  onHint: (text: string | null) => void;
  /** The caret's offset and insert mode, for the chips */
  onCaret?: (s: EditState) => void;
  /** -1 after Escape: Tab then goes on to the next control, not back into the field */
  keysTabIndex?: number;
}

function HexEditorComponent({
  value,
  encoding,
  width,
  maxHeight,
  fill = false,
  narrowest = 8,
  readOnly = false,
  placeholder,
  editing,
  onEditing,
  onLeave,
  onHint,
  onCaret,
  keysTabIndex = 0,
}: HexEditorProps) {
  const { t } = useTranslation();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scale = useCanvasScale();
  const mode = useThemeMode();
  const [edit, setEdit] = useState<EditState>(INITIAL_EDIT);
  const editRef = useRef(edit);
  editRef.current = edit;
  const [firstRow, setFirstRow] = useState(0);
  const composing = useRef(false);

  const bytes = value.bytes;
  const length = bytes?.length ?? 0;
  const { layout, totalRows, rows, height } = hexFieldLayout(
    length,
    width,
    maxHeight,
    charWidth(),
    narrowest
  );
  const rowBytes = layout.rowBytes;
  const scrollable = totalRows > rows;
  const fieldHeight = fill ? Math.max(height, maxHeight) : height;
  const canvasWidth = Math.max(1, width - SCROLLBAR_WIDTH);
  const shownFirst = clampFirstRow(firstRow, rows, totalRows);
  const canEdit = bytes !== null && !readOnly;

  // `value` is a new object at each drawing: an effect of it would set the view each time
  const { setView } = value;
  useEffect(() => setView(shownFirst, rows, rowBytes), [setView, shownFirst, rows, rowBytes]);

  useEffect(() => onCaret?.(edit), [edit, onCaret]);

  // Draw
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, canvasWidth, height, scale);
    if (!ctx) return;
    ctx.font = HEX_FONT;
    ctx.textBaseline = 'middle';
    const cw = ctx.measureText('0').width;
    const sel = editing ? selection(edit) : null;
    const spec: HexRowsSpec = {
      width: canvasWidth,
      // The rule between the columns ends with the rows (the chips sit under them)
      height: FIELD_PAD_TOP + rows * ROW_HEIGHT,
      top: FIELD_PAD_TOP,
      header: false,
      firstRow: shownFirst,
      rows,
      bytes: length,
      digits: editorDigits(length),
      layout,
      byteAt: o => bytes?.byteAt(o),
    };
    const drawn = drawHexRows(
      ctx,
      {
        ...spec,
        selection: sel ? { ...sel, column: edit.column } : null,
        caret:
          editing && canEdit
            ? { offset: edit.caret, nibble: edit.nibble, column: edit.column, insert: edit.insert }
            : null,
      },
      cw
    );
    registerCanvasExport(canvas, svg => drawHexRows(svg, spec, cw), { textRuns: true });
    (canvas as HexCanvas).bmRows = drawn;
    // The hidden textarea sits under the caret, so an IME's window opens there
    const input = inputRef.current;
    if (input) {
      const row = Math.floor(Math.min(edit.caret, Math.max(0, length - 1)) / rowBytes) - shownFirst;
      const i = edit.caret % rowBytes;
      const x =
        edit.column === 'hex'
          ? PAD_X + (layout.hex + i * 3 + (i >= 8 ? 1 : 0)) * cw
          : PAD_X + (layout.ascii + i) * cw;
      input.style.left = `${Math.max(0, Math.min(canvasWidth - 4, x))}px`;
      input.style.top = `${FIELD_PAD_TOP + Math.max(0, Math.min(rows - 1, row)) * ROW_HEIGHT}px`;
    }
  }, [
    bytes,
    value.version,
    length,
    canvasWidth,
    height,
    scale,
    mode,
    shownFirst,
    rows,
    layout,
    rowBytes,
    edit,
    editing,
    canEdit,
  ]);

  /** Keeps the caret's row on screen */
  const reveal = useCallback(
    (s: EditState) => {
      const len = bytes?.length ?? 0;
      const at = s.caret >= len && len > 0 && len % rowBytes === 0 ? len - 1 : s.caret;
      const row = Math.floor(at / rowBytes);
      const total = Math.max(1, Math.ceil(len / rowBytes));
      setFirstRow(f => {
        const cur = clampFirstRow(f, rows, total);
        if (row < cur) return row;
        if (row >= cur + rows) return clampFirstRow(row - rows + 1, rows, total);
        return cur;
      });
    },
    [bytes, rowBytes, rows]
  );

  /** Applies an action; `changed`: it edited the bytes (a commit follows) */
  const apply = useCallback(
    (fn: (s: EditState) => EditState, changes: boolean) => {
      if (!bytes) return;
      if (changes && !canEdit) return;
      const before = bytes.version;
      const next = fn(editRef.current);
      editRef.current = next;
      setEdit(next);
      reveal(next);
      if (bytes.version !== before) value.edited();
    },
    [bytes, canEdit, reveal, value]
  );

  /** Leaving the field, or an undo: a digit that waits for its second one is given up */
  const dropDigit = () => {
    if (!bytes) return;
    editRef.current = dropHalf(editRef.current, bytes);
    setEdit(editRef.current);
  };

  const encode = useCallback(
    (text: string): Uint8Array | null => {
      const e = encodingOf(encoding) ?? encodingOf('utf-8');
      const r = e?.encode(text);
      return r && r.ok ? r.bytes : null;
    },
    [encoding]
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || !bytes) return;
    const mod = e.ctrlKey || e.metaKey;
    const s = editRef.current;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      dropDigit();
      value.flush();
      onLeave();
      return;
    }
    // The sheet's undo and redo keys go on to the window; the editor's other keys stay in it
    if (mod && ['z', 'y'].includes(letterOf(e))) {
      dropDigit();
      return;
    }
    // The canvas's own keys (Delete removes a node) never see the editor's
    e.stopPropagation();
    if (mod && letterOf(e) === 'a') {
      e.preventDefault();
      apply(st => selectAll(st, bytes), false);
      return;
    }
    if (e.key === 'Insert' && !mod) {
      e.preventDefault();
      apply(toggleInsert, false);
      return;
    }
    const moves: Record<string, Move> = {
      ArrowLeft: 'left',
      ArrowRight: 'right',
      ArrowUp: 'up',
      ArrowDown: 'down',
      Home: 'rowStart',
      End: 'rowEnd',
      PageUp: 'pageUp',
      PageDown: 'pageDown',
    };
    let m = moves[e.key];
    if (m) {
      e.preventDefault();
      if (e.ctrlKey && m === 'rowStart') m = 'start';
      if (e.ctrlKey && m === 'rowEnd') m = 'end';
      const mv = m;
      apply(st => move(st, bytes, mv, e.shiftKey, rowBytes, Math.max(1, rows - 1)), false);
      return;
    }
    if (mod) return; // copy, cut and paste come as their events
    if (e.key === 'Backspace') {
      e.preventDefault();
      apply(st => backspace(st, bytes), true);
      return;
    }
    if (e.key === 'Delete') {
      e.preventDefault();
      apply(st => deleteForward(st, bytes), true);
      return;
    }
    if (e.key === 'Tab') return; // leaves the field
    if (s.column === 'hex') {
      const d = hexDigit(e.key);
      if (e.key.length === 1 || e.key === 'Enter') e.preventDefault();
      if (d !== null) apply(st => typeNibble(st, bytes, d), true);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const b = encode('\n');
      if (b) apply(st => typeBytes(st, bytes, b), true);
    }
    // Other keys in the text column arrive as text (onInput), an IME's too
  };

  const takeText = (text: string) => {
    if (!text || !bytes) return;
    if (editRef.current.column !== 'text') return;
    const b = encode(text);
    if (b) apply(st => typeBytes(st, bytes, b), true);
  };

  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (composing.current) return;
    const text = el.value;
    el.value = '';
    takeText(text);
  };

  const selectedBytes = (): Uint8Array | null => {
    const sel = selection(editRef.current);
    if (!sel || !bytes) return null;
    if (!bytes.isKnown(sel.start, sel.end)) return null;
    return bytes.read(sel.start, sel.end).bytes;
  };

  const copyText = (b: Uint8Array): string => {
    if (editRef.current.column === 'hex') return hexCopyText(b);
    const e = encodingOf(encoding) ?? encodingOf('utf-8');
    return e ? e.decode(b).text : '';
  };

  const onCopy = (e: React.ClipboardEvent) => {
    const b = selectedBytes();
    e.preventDefault();
    if (b) e.clipboardData.setData('text/plain', copyText(b));
  };
  const onCut = (e: React.ClipboardEvent) => {
    const b = selectedBytes();
    e.preventDefault();
    if (!b || !bytes || !canEdit) return;
    e.clipboardData.setData('text/plain', copyText(b));
    apply(st => deleteForward(st, bytes), true);
  };
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    if (!bytes || !canEdit) return;
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    let b: Uint8Array | null;
    if (editRef.current.column === 'hex') {
      b = parseHexPaste(text);
      if (!b) {
        b = new TextEncoder().encode(text);
        if (!pasteHintShown) {
          pasteHintShown = true;
          onHint(t('tools.bitsmixer.nodes.input.pastedText'));
        }
      }
    } else {
      b = encode(text);
    }
    if (b && b.length) {
      const pasted = b;
      apply(st => paste(st, bytes, pasted), true);
    }
  };

  // The pointer: a press puts the caret where it is, a drag selects
  const hitAt = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const zoom = rect.width / canvasWidth || 1;
    return hexHitTest(
      (clientX - rect.left) / zoom,
      (clientY - rect.top) / zoom,
      { top: FIELD_PAD_TOP, firstRow: shownFirst, rows, layout, bytes: length },
      charWidth(),
      true
    );
  };

  const onMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    inputRef.current?.focus({ preventScroll: true });
    onEditing(true);
    const near = hitAt(e.clientX, e.clientY);
    // The ground under the value's last row: the end, where typing appends
    const isUnder =
      e.clientY >= (canvasRef.current?.getBoundingClientRect().bottom ?? Infinity) &&
      shownFirst + rows >= totalRows;
    const hit = near && isUnder ? { ...near, offset: length, nibble: 0 as const } : near;
    if (!hit || !bytes) return;
    apply(st => place(st, bytes, hit, e.shiftKey), false);
    const down = e.shiftKey ? (editRef.current.anchor ?? hit.offset) : hit.offset;
    let dragged = false;
    const win = ownerWindowOf(e.currentTarget);
    const moveFn = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      const over = hitAt(ev.clientX, ev.clientY);
      if (!over) return;
      if (!dragged && over.offset === hit.offset) return;
      dragged = true;
      apply(st => ({ ...dragTo(st, bytes, down, over.offset), column: hit.column }), false);
    };
    const end = () => {
      win.removeEventListener('mousemove', moveFn);
      win.removeEventListener('mouseup', end);
      win.removeEventListener('blur', end);
    };
    win.addEventListener('mousemove', moveFn);
    win.addEventListener('mouseup', end);
    win.addEventListener('blur', end);
  };

  // The wheel scrolls rows when there are more than shown (never the canvas's zoom)
  const latest = useRef({ shownFirst, rows, totalRows, scrollable });
  latest.current = { shownFirst, rows, totalRows, scrollable };
  const wheelRest = useRef(0);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    return onOwnWheel(root, e => {
      const l = latest.current;
      if (!l.scrollable) return;
      e.preventDefault();
      e.stopPropagation();
      const px = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * ROW_HEIGHT : e.deltaY;
      wheelRest.current += px / ROW_HEIGHT;
      const step = Math.trunc(wheelRest.current);
      if (!step) return;
      wheelRest.current -= step;
      setFirstRow(clampFirstRow(l.shownFirst + step, l.rows, l.totalRows));
    });
  }, []);

  const thumb = thumbOf({ firstRow: shownFirst, rows }, totalRows, fieldHeight);
  const onThumbDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startTop = thumb.top;
    const win = ownerWindowOf(e.currentTarget);
    const zoom = (rootRef.current?.getBoundingClientRect().height ?? fieldHeight) / fieldHeight;
    const uncover = coverForDrag(e.currentTarget, 'default');
    const moveFn = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      const top = startTop + (ev.clientY - startY) / zoom;
      setFirstRow(rowForThumb(top, { firstRow: shownFirst, rows }, totalRows, fieldHeight));
    };
    const end = () => {
      uncover();
      win.removeEventListener('mousemove', moveFn);
      win.removeEventListener('mouseup', end);
    };
    win.addEventListener('mousemove', moveFn);
    win.addEventListener('mouseup', end);
  };
  const onTrackDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const y = ((e.clientY - rect.top) / rect.height) * fieldHeight;
    setFirstRow(
      rowForThumb(y - thumb.height / 2, { firstRow: shownFirst, rows }, totalRows, fieldHeight)
    );
  };

  return (
    <div
      data-node-control
      ref={rootRef}
      className={styles.hexEditor}
      style={{ width, height: fieldHeight }}
      // The caret and the first row shown, for the e2e checks
      data-bm-caret={edit.caret}
      data-bm-first-row={shownFirst}
      onMouseDown={onMouseDown}
    >
      <canvas ref={canvasRef} data-bm-input-canvas className={styles.hexCanvas} />
      {length === 0 && !editing && <span className={styles.placeholder}>{placeholder}</span>}
      <div
        data-node-control
        className={styles.track}
        style={{ width: SCROLLBAR_WIDTH, visibility: scrollable ? 'visible' : 'hidden' }}
        onMouseDown={onTrackDown}
      >
        <div
          data-node-control
          className={styles.thumb}
          style={{ top: thumb.top, height: thumb.height }}
          onMouseDown={onThumbDown}
        />
      </div>
      <textarea
        ref={inputRef}
        className={styles.keys}
        data-bm-input-keys
        data-own-caret
        tabIndex={keysTabIndex}
        aria-label={t('tools.bitsmixer.nodes.input.hexLabel')}
        readOnly={readOnly}
        aria-readonly={!canEdit}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        rows={1}
        onFocus={() => onEditing(true)}
        onBlur={() => {
          dropDigit();
          value.flush();
          onEditing(false);
        }}
        onKeyDown={onKeyDown}
        onInput={onInput}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={e => {
          composing.current = false;
          const el = e.currentTarget;
          const text = el.value;
          el.value = '';
          takeText(text);
        }}
        onCopy={onCopy}
        onCut={onCut}
        onPaste={onPaste}
      />
    </div>
  );
}

export const HexEditor = memo(HexEditorComponent);

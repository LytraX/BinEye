/**
 * The Input node's hex editor (UI.md, "The Input node's editor"): the hex view's rows (offset,
 * hex, text, drawn by the same renderer), edited in place. The keys go to a hidden textarea under
 * the caret, which also takes the clipboard and an IME's text; the canvas draws the caret and the
 * selection in both columns. The field grows with the value up to `maxHeight`, then scrolls.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { encodingOf, type EncodingId } from '@shared/tools/bitsmixer/encodings/encodings';
import { registerCanvasExport } from '@features/node-canvas/export/canvas-export';
import { prepareCanvas, useCanvasScale } from '@ui/canvas/canvas-scale';
import {
  drawHexRows,
  fitHexLayout,
  hexCharWidth,
  hexHitTest,
  HEX_FONT,
  ROW_HEIGHT,
  type DrawnRow,
  type HexRowsSpec,
} from '@/bitsmixer/features/hex/hex-render';
import { PAD_X, SCROLLBAR_WIDTH, type HexLayout } from '@shared/tools/bitsmixer/hex-layout';
import { clampFirstRow, rowForThumb, thumbOf } from '@/bitsmixer/features/hex/hex-windows';
import {
  backspace,
  deleteForward,
  dragTo,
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

/** The padding above the rows and below them: the Text view's top padding */
const PAD_Y = 3;
const PAD_BOTTOM = 3;

/** Offsets in the editor: at least 4 digits (a key's rows read `0000`, `0010`) */
export function editorDigits(size: number): number {
  let d = 4;
  while (d < 16 && size >= 16 ** d) d++;
  return d;
}

/** The font's character width in CSS px (measured once): the hex renderer's */
const charWidth = hexCharWidth;

/** 16 bytes a row when they fit the width, else 8: the Hex view's rule too (`fitHexLayout`) */
export function editorLayout(width: number, size: number): HexLayout {
  return fitHexLayout(width - SCROLLBAR_WIDTH, editorDigits(size));
}

/** The pasted-not-hex hint is said once a session */
let pasteHintShown = false;

type HexCanvas = HTMLCanvasElement & { bmRows?: DrawnRow[] };

export interface HexEditorProps {
  value: InputBytes;
  encoding: EncodingId;
  width: number;
  maxHeight: number;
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
  const [edit, setEdit] = useState<EditState>(INITIAL_EDIT);
  const editRef = useRef(edit);
  editRef.current = edit;
  const [firstRow, setFirstRow] = useState(0);
  const composing = useRef(false);

  const bytes = value.bytes;
  const length = bytes?.length ?? 0;
  const layout = editorLayout(width, length);
  const rowBytes = layout.rowBytes;
  const totalRows = Math.max(1, Math.ceil(length / rowBytes));
  const maxRows = Math.max(1, Math.floor((maxHeight - PAD_Y - PAD_BOTTOM) / ROW_HEIGHT));
  const rows = Math.min(totalRows, maxRows);
  const height = rows * ROW_HEIGHT + PAD_Y + PAD_BOTTOM;
  const scrollable = totalRows > rows;
  const canvasWidth = Math.max(1, width - SCROLLBAR_WIDTH);
  const shownFirst = clampFirstRow(firstRow, rows, totalRows);
  const canEdit = bytes !== null;

  useEffect(() => {
    value.setView(shownFirst, rows, rowBytes);
  }, [value, shownFirst, rows, rowBytes]);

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
      height: PAD_Y + rows * ROW_HEIGHT,
      top: PAD_Y,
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
      input.style.top = `${PAD_Y + Math.max(0, Math.min(rows - 1, row)) * ROW_HEIGHT}px`;
    }
  }, [
    bytes,
    value.version,
    length,
    canvasWidth,
    height,
    scale,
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
      value.flush();
      onLeave();
      return;
    }
    // The sheet's undo and redo keys go on to the window; the editor's other keys stay in it
    if (mod && ['z', 'y'].includes(letterOf(e))) return;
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
    if (!b || !bytes) return;
    e.clipboardData.setData('text/plain', copyText(b));
    apply(st => deleteForward(st, bytes), true);
  };
  const onPaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    if (!bytes) return;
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
      { top: PAD_Y, firstRow: shownFirst, rows, layout, bytes: length },
      charWidth(),
      true
    );
  };

  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    inputRef.current?.focus({ preventScroll: true });
    onEditing(true);
    const hit = hitAt(e.clientX, e.clientY);
    if (!hit || !bytes) return;
    apply(st => place(st, bytes, hit, e.shiftKey), false);
    const down = e.shiftKey ? (editRef.current.anchor ?? hit.offset) : hit.offset;
    let dragged = false;
    const moveFn = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      const over = hitAt(ev.clientX, ev.clientY);
      if (!over) return;
      if (!dragged && over.offset === hit.offset) return;
      dragged = true;
      apply(st => ({ ...dragTo(st, bytes, down, over.offset), column: hit.column }), false);
    };
    const end = () => {
      window.removeEventListener('mousemove', moveFn);
      window.removeEventListener('mouseup', end);
      window.removeEventListener('blur', end);
    };
    window.addEventListener('mousemove', moveFn);
    window.addEventListener('mouseup', end);
    window.addEventListener('blur', end);
  };

  // The wheel scrolls rows when there are more than shown (never the canvas's zoom)
  const latest = useRef({ shownFirst, rows, totalRows, scrollable });
  latest.current = { shownFirst, rows, totalRows, scrollable };
  const wheelRest = useRef(0);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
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
    };
    root.addEventListener('wheel', onWheel, { passive: false });
    return () => root.removeEventListener('wheel', onWheel);
  }, []);

  const thumb = thumbOf({ firstRow: shownFirst, rows }, totalRows, height);
  const onThumbDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    const startTop = thumb.top;
    const zoom = (rootRef.current?.getBoundingClientRect().height ?? height) / height;
    const moveFn = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end();
      const top = startTop + (ev.clientY - startY) / zoom;
      setFirstRow(rowForThumb(top, { firstRow: shownFirst, rows }, totalRows, height));
    };
    const end = () => {
      window.removeEventListener('mousemove', moveFn);
      window.removeEventListener('mouseup', end);
    };
    window.addEventListener('mousemove', moveFn);
    window.addEventListener('mouseup', end);
  };
  const onTrackDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const y = ((e.clientY - rect.top) / rect.height) * height;
    setFirstRow(
      rowForThumb(y - thumb.height / 2, { firstRow: shownFirst, rows }, totalRows, height)
    );
  };

  return (
    <div
      ref={rootRef}
      className={styles.hexEditor}
      style={{ width, height }}
      // The caret and the first row shown, for the e2e checks
      data-bm-caret={edit.caret}
      data-bm-first-row={shownFirst}
      onMouseDown={e => e.stopPropagation()}
    >
      <canvas
        ref={canvasRef}
        data-bm-input-canvas
        className={styles.hexCanvas}
        onMouseDown={onMouseDown}
      />
      {length === 0 && !editing && <span className={styles.placeholder}>{placeholder}</span>}
      <div
        className={styles.track}
        style={{ width: SCROLLBAR_WIDTH, visibility: scrollable ? 'visible' : 'hidden' }}
        onMouseDown={onTrackDown}
      >
        <div
          className={styles.thumb}
          style={{ top: thumb.top, height: thumb.height }}
          onMouseDown={onThumbDown}
        />
      </div>
      <textarea
        ref={inputRef}
        className={styles.keys}
        data-bm-input-keys
        tabIndex={keysTabIndex}
        aria-label={t('tools.bitsmixer.nodes.input.hexLabel')}
        aria-readonly={!canEdit}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        rows={1}
        onFocus={() => onEditing(true)}
        onBlur={() => {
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

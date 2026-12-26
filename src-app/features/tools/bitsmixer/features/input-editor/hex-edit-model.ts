/**
 * The hex editor's editing model (UI.md, "The Input node's editor"): the caret, the selection,
 * overwrite and insert, typing a nibble at a time in the hex column or characters in the text
 * column, Backspace and Delete, paste and the moves. Pure: each action takes the state and the
 * bytes (a PatchedBytes, which it edits) and returns the next state.
 *
 * - **The caret** is a byte offset, 0 to the length (the length: after the last byte, where
 *   typing appends), with the nibble (0 the high digit, 1 the low) in the hex column.
 * - **The selection** is [min(anchor, caret), max(anchor, caret)) in bytes: the same range in
 *   both columns. No anchor, or the anchor at the caret: nothing selected.
 * - **Overwrite** (the default) types over the byte at the caret, and appends at the end.
 *   **Insert** puts a new byte before it.
 */
import type { PatchedBytes } from './patched-bytes';

export type Column = 'hex' | 'text';

export interface EditState {
  caret: number;
  nibble: 0 | 1;
  column: Column;
  /** Where a selection started; null for none */
  anchor: number | null;
  insert: boolean;
}

export const INITIAL_EDIT: EditState = {
  caret: 0,
  nibble: 0,
  column: 'hex',
  anchor: null,
  insert: false,
};

/** The selected range [start, end), or null when nothing is selected */
export function selection(s: EditState): { start: number; end: number } | null {
  if (s.anchor === null || s.anchor === s.caret) return null;
  return { start: Math.min(s.anchor, s.caret), end: Math.max(s.anchor, s.caret) };
}

/** The hex digit's value of a key, or null */
export function hexDigit(key: string): number | null {
  return key.length === 1 && /[0-9a-fA-F]/.test(key) ? parseInt(key, 16) : null;
}

function clamp(n: number, max: number): number {
  return Math.min(Math.max(0, n), max);
}

/** The selection's bytes removed; the caret where it began */
function dropSelection(s: EditState, b: PatchedBytes): EditState {
  const sel = selection(s);
  if (!sel) return { ...s, anchor: null };
  b.replace(sel.start, sel.end - sel.start);
  return { ...s, caret: sel.start, nibble: 0, anchor: null };
}

/**
 * A hex digit typed in the hex column. It keeps the other half of the byte under it. Over a byte
 * that isn't here yet (a large value's window on its way) that half is unknown: the first digit
 * changes nothing and waits for the second, which writes the whole byte, there by then or not
 */
export function typeNibble(s0: EditState, b: PatchedBytes, digit: number): EditState {
  let s = s0;
  if (selection(s)) {
    // Typing over a selection replaces it (both modes): its bytes go, the digit starts a new byte
    s = dropSelection(s, b);
    b.replace(s.caret, 0, Uint8Array.of(digit << 4));
    return { ...s, column: 'hex', nibble: 1 };
  }
  s = { ...s, anchor: null, column: 'hex' };
  const at = s.caret;
  if (s.nibble === 0) {
    if (s.insert || at >= b.length) {
      b.replace(at, 0, Uint8Array.of(digit << 4));
    } else {
      const old = b.byteAt(at);
      if (old === undefined) {
        s = { ...s, nibble: 1 };
        b.half = { digit, by: s };
        return s;
      }
      b.replace(at, 1, Uint8Array.of((digit << 4) | (old & 0x0f)));
    }
    return { ...s, nibble: 1 };
  }
  // The low digit of the byte at the caret (typed, or there already)
  const old = b.half?.by === s0 ? b.half.digit << 4 : b.byteAt(at);
  if (old === undefined) return s0;
  b.replace(at, 1, Uint8Array.of((old & 0xf0) | digit));
  return { ...s, caret: at + 1, nibble: 0 };
}

/** The digit waiting for its second one is given up (the field left, an undo): it wasn't typed */
export function dropHalf(s: EditState, b: PatchedBytes): EditState {
  if (b.half?.by !== s) return s;
  b.half = null;
  return { ...s, nibble: 0 };
}

/** Bytes typed in the text column (a character's encoding), or pasted */
export function typeBytes(s0: EditState, b: PatchedBytes, bytes: Uint8Array): EditState {
  if (!bytes.length) return s0;
  let s = s0;
  if (selection(s)) {
    s = dropSelection(s, b);
    b.replace(s.caret, 0, bytes);
  } else {
    s = { ...s, anchor: null };
    const at = s.caret;
    if (s.insert) b.replace(at, 0, bytes);
    else b.replace(at, Math.min(bytes.length, b.length - at), bytes);
  }
  return { ...s, caret: s.caret + bytes.length, nibble: 0 };
}

/** Paste: replaces the selection; without one, inserted (insert) or typed over (overwrite) */
export const paste = typeBytes;

/** Backspace: the selection, else a half-typed byte's step back, else the byte before the caret */
export function backspace(s: EditState, b: PatchedBytes): EditState {
  if (selection(s)) return dropSelection(s, b);
  if (s.nibble === 1) return { ...s, nibble: 0, anchor: null };
  if (s.caret === 0) return { ...s, anchor: null };
  b.replace(s.caret - 1, 1);
  return { ...s, caret: s.caret - 1, nibble: 0, anchor: null };
}

/** Delete: the selection, else the byte at the caret */
export function deleteForward(s: EditState, b: PatchedBytes): EditState {
  if (selection(s)) return dropSelection(s, b);
  if (s.caret < b.length) b.replace(s.caret, 1);
  return { ...s, nibble: 0, anchor: null };
}

export function selectAll(s: EditState, b: PatchedBytes): EditState {
  return { ...s, anchor: 0, caret: b.length, nibble: 0 };
}

export function toggleInsert(s: EditState): EditState {
  return { ...s, insert: !s.insert };
}

/**
 * A caret placed by the pointer (a click; Shift extends the selection from where it was). On a byte
 * that isn't here yet it goes to the first digit: a second one alone couldn't be typed over it
 */
export function place(
  s: EditState,
  b: PatchedBytes,
  at: { offset: number; nibble: 0 | 1; column: Column },
  extend: boolean
): EditState {
  const caret = clamp(at.offset, b.length);
  if (extend) {
    return { ...s, anchor: s.anchor ?? s.caret, caret, nibble: 0, column: at.column };
  }
  return {
    ...s,
    caret,
    nibble: at.column === 'hex' && b.byteAt(caret) !== undefined ? at.nibble : 0,
    column: at.column,
    anchor: null,
  };
}

/** A drag from where the pointer went down: the selection covers both bytes */
export function dragTo(s: EditState, b: PatchedBytes, down: number, over: number): EditState {
  const a = clamp(down, b.length);
  const o = clamp(over, b.length);
  if (o >= a) return { ...s, anchor: a, caret: Math.min(b.length, o + 1), nibble: 0 };
  return { ...s, anchor: Math.min(b.length, a + 1), caret: o, nibble: 0 };
}

export type Move =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'rowStart'
  | 'rowEnd'
  | 'start'
  | 'end'
  | 'pageUp'
  | 'pageDown';

/**
 * A move of the caret. In the hex column Left and Right step a digit at a time; with Shift they
 * step a byte and extend the selection. Rows are `rowBytes` wide; a page is `pageRows` rows.
 */
export function move(
  s: EditState,
  b: PatchedBytes,
  m: Move,
  extend: boolean,
  rowBytes: number,
  pageRows: number
): EditState {
  const len = b.length;
  const anchor = extend ? (s.anchor ?? s.caret) : null;
  // Without Shift, a selection collapses to its edge first
  const sel = selection(s);
  if (!extend && sel && (m === 'left' || m === 'right')) {
    return { ...s, caret: m === 'left' ? sel.start : sel.end, nibble: 0, anchor: null };
  }
  let caret = s.caret;
  let nibble: 0 | 1 = extend ? 0 : s.nibble;
  const byDigit = s.column === 'hex' && !extend;
  switch (m) {
    case 'left':
      if (byDigit && nibble === 1) nibble = 0;
      else if (caret > 0) {
        caret--;
        nibble = byDigit ? 1 : 0;
      }
      break;
    case 'right':
      if (byDigit && nibble === 0 && caret < len) nibble = 1;
      else if (caret < len) {
        caret++;
        nibble = 0;
      }
      break;
    case 'up':
      if (caret >= rowBytes) caret -= rowBytes;
      break;
    case 'down':
      caret = Math.min(len, caret + rowBytes);
      break;
    case 'pageUp':
      caret = Math.max(caret % rowBytes, caret - rowBytes * pageRows);
      break;
    case 'pageDown':
      caret = Math.min(len, caret + rowBytes * pageRows);
      break;
    case 'rowStart':
      caret -= caret % rowBytes;
      nibble = 0;
      break;
    case 'rowEnd':
      // The row's last byte; with Shift, past it, so the selection takes it
      caret = Math.min(len, caret - (caret % rowBytes) + rowBytes - (extend ? 0 : 1));
      nibble = 0;
      break;
    case 'start':
      caret = 0;
      nibble = 0;
      break;
    case 'end':
      caret = len;
      nibble = 0;
      break;
  }
  if (caret >= len) nibble = 0;
  return { ...s, caret, nibble, anchor };
}

/** The state kept valid for bytes that changed under it (another value, a reload) */
export function clampState(s: EditState, b: PatchedBytes): EditState {
  const caret = clamp(s.caret, b.length);
  const anchor = s.anchor === null ? null : clamp(s.anchor, b.length);
  return {
    ...s,
    caret,
    anchor,
    nibble: caret === s.caret && caret < b.length ? s.nibble : 0,
  };
}

/**
 * An Input node's value as the manifest keeps it (DOCUMENT.md, "Sources"), and back.
 * Pure.
 *
 * - The editor's **mode** (Hex or Text) and its text's **encoding** belong to the source, and so
 *   does the line end **Enter** types in Text mode (`enter`), written only when one was chosen.
 * - **Inline** (up to 4 KiB) the bytes are readable in the manifest: as hex (`form: "hex"`), or as
 *   the text (`form: "text"`) when the editor is in Text mode and the bytes are valid in its
 *   encoding. Text in an encoding other than UTF-8 needs `kindVersion: 2` (an older BinEye would
 *   read the text as UTF-8 and get other bytes; with 2 it shows the source as needing a newer
 *   BinEye instead). Bytes in Text mode that aren't valid text stay hex, with `view: "text"`.
 * - **Embedded** (an entry), `form` is the editor's mode and `encoding` its encoding: the bytes
 *   are in the entry, with the edits made since as a `patch` over it (`kindVersion` 2).
 */
import {
  DEFAULT_ENCODING,
  encodingOf,
  type EncodingId,
} from '@shared/tools/bitsmixer/encodings/encodings';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import {
  embeddedDataVersion,
  type EmbeddedDataDoc,
  type InlineDataDoc,
  type SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { bytesToHex } from '@shared/utils/hex';
import type { PatchPiece } from './patched-bytes';
import { isLineEnd, type LineEnd } from './line-ends';

import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';

export type InputMode = 'hex' | 'text';

export interface InputLook {
  mode: InputMode;
  encoding: EncodingId;
  /** The line end Enter types in Text mode, when one was chosen (else the text's own, or LF) */
  enter?: LineEnd;
}

interface DataRef {
  kind?: unknown;
  mode?: unknown;
  form?: unknown;
  view?: unknown;
  encoding?: unknown;
  enter?: unknown;
  value?: unknown;
}

/**
 * The editor's mode, encoding and Enter of a data source (Hex and UTF-8 when it says nothing, and
 * no Enter chosen)
 */
export function lookOf(ref: SourceDoc | undefined): InputLook {
  const r = (ref ?? {}) as DataRef;
  const mode = (r.view ?? r.form) === 'text' ? 'text' : 'hex';
  const encoding = typeof r.encoding === 'string' ? r.encoding : DEFAULT_ENCODING;
  return isLineEnd(r.enter) ? { mode, encoding, enter: r.enter } : { mode, encoding };
}

/** How much of a file past what Text edits in memory decides whether it opens in Text */
export const READS_AS_TEXT_PREFIX = 64 * 1024;

/** The control bytes a text may hold: tab, LF, FF and CR */
const TEXT_CONTROLS = new Set([0x09, 0x0a, 0x0c, 0x0d]);

/**
 * A check of bytes as text, given in parts in order: valid UTF-8 with no control byte below 0x20
 * other than tab, LF, FF and CR (a NUL or an ESC says binary). Each part answers whether the bytes
 * so far read as text; `more`: more bytes follow, so a character cut at the part's end is no fault.
 */
export function textCheck(): (part: Uint8Array, more: boolean) => boolean {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return (part, more) => {
    for (const b of part) if (b < 0x20 && !TEXT_CONTROLS.has(b)) return false;
    try {
      decoder.decode(part, { stream: more });
      return true;
    } catch {
      return false;
    }
  };
}

/** Whether bytes read as text (`textCheck`); `cut`: they are the start of something longer */
export function readsAsText(bytes: Uint8Array, cut = false): boolean {
  return textCheck()(bytes, cut);
}

/** What a reference writes of its look beside the bytes: the encoding and Enter, when not the defaults */
export function lookFields(look: InputLook) {
  return {
    ...(look.encoding === DEFAULT_ENCODING ? {} : { encoding: look.encoding }),
    ...(look.enter ? { enter: look.enter } : {}),
  };
}

/** The bytes as text in the encoding, when they are exactly that text (decode, then encode back) */
export function exactText(bytes: Uint8Array, encoding: EncodingId): string | null {
  const e = encodingOf(encoding);
  if (!e || !e.ready) return null;
  const d = e.decode(bytes);
  if (d.badBytes) return null;
  const back = e.encode(d.text);
  if (!back.ok || back.bytes.length !== bytes.length) return null;
  for (let i = 0; i < bytes.length; i++) if (back.bytes[i] !== bytes[i]) return null;
  return d.text;
}

/**
 * The file an Input's bytes were loaded from (*Load file…*): its name, and its `origin` (where it
 * was, its size, when). Edits keep both: the value still came from that file.
 */
export interface LoadedFrom {
  name?: string | null;
  origin?: Record<string, unknown>;
}

/** The loaded file a reference names, to keep in the next one */
export function loadedFrom(ref: SourceDoc | undefined): LoadedFrom {
  const r = (ref ?? {}) as { name?: unknown; origin?: unknown };
  return {
    ...(typeof r.name === 'string' && r.name ? { name: r.name } : {}),
    ...(r.origin && typeof r.origin === 'object' && !Array.isArray(r.origin)
      ? { origin: r.origin as Record<string, unknown> }
      : {}),
  };
}

/** The inline reference for bytes the user typed, in the editor's look */
export function inlineRef(
  id: string,
  bytes: Uint8Array,
  look: InputLook,
  from: LoadedFrom = {}
): InlineDataDoc {
  const utf8 = look.encoding === DEFAULT_ENCODING;
  const named = {
    ...(from.name ? { name: from.name } : {}),
    ...(from.origin ? { origin: from.origin } : {}),
  };
  if (look.mode === 'text') {
    const text = exactText(bytes, look.encoding);
    if (text !== null) {
      return {
        id,
        kind: 'data',
        kindVersion: utf8 ? 1 : 2,
        mode: 'inline',
        form: 'text',
        value: text,
        ...lookFields(look),
        ...named,
      } as InlineDataDoc;
    }
    // Not valid text in the encoding: kept as hex, the editor still in Text mode
    return {
      id,
      kind: 'data',
      kindVersion: 1,
      mode: 'inline',
      form: 'hex',
      value: bytesToHex(bytes),
      view: 'text',
      ...lookFields(look),
      ...named,
    } as InlineDataDoc;
  }
  return {
    id,
    kind: 'data',
    kindVersion: 1,
    mode: 'inline',
    form: 'hex',
    value: bytesToHex(bytes),
    ...lookFields(look),
    ...named,
  } as InlineDataDoc;
}

/** A reference with another look, its bytes unchanged (the Hex | Text switch, the encoding) */
export function withLook(ref: SourceDoc, look: InputLook): SourceDoc {
  const r = ref as SourceDoc & DataRef & { id: string };
  if (r.kind !== 'data') return ref;
  if (r.mode === 'inline') {
    const bytes = inlineBytes(ref as InlineDataDoc);
    if (!bytes) return ref;
    return inlineRef(r.id, bytes, look, loadedFrom(ref));
  }
  const {
    view: _view,
    encoding: _encoding,
    enter: _enter,
    ...rest
  } = r as DataRef & Record<string, unknown>;
  void _view;
  void _encoding;
  void _enter;
  return { ...rest, form: look.mode, ...lookFields(look) } as SourceDoc;
}

// ---- a patch over an entry (DOCUMENT.md, "The patch") ---------------------------------------

/** An embedded value's patch (none: empty) */
export function patchOfRef(ref: SourceDoc | undefined): PatchPiece[] {
  const r = ref as { kind?: unknown; mode?: unknown; patch?: unknown } | undefined;
  if (!r || r.kind !== 'data' || r.mode !== 'embedded' || !Array.isArray(r.patch)) return [];
  return r.patch as PatchPiece[];
}

/**
 * A new patch that reuses the pieces of the one before it that did not change, so the steps of a
 * history that each hold their patch share them instead of each holding its own copy of the hex
 */
export function sharePatchPieces(next: PatchPiece[], before: readonly PatchPiece[]): PatchPiece[] {
  if (!before.length) return next;
  const earlier = new Map<number, PatchPiece[]>();
  for (const piece of before) {
    const same = earlier.get(piece.at);
    if (same) same.push(piece);
    else earlier.set(piece.at, [piece]);
  }
  return next.map(
    piece =>
      earlier.get(piece.at)?.find(old => old.delete === piece.delete && old.hex === piece.hex) ??
      piece
  );
}

/**
 * An embedded value's reference with this patch (`kindVersion` 2), or without one (1); `size` is
 * the patched value's
 */
export function refWithPatch(ref: SourceDoc, patch: PatchPiece[], size: number): SourceDoc {
  const r = ref as SourceDoc & { kind?: unknown; mode?: unknown };
  if (r.kind !== 'data' || r.mode !== 'embedded') return ref;
  const { patch: _old, ...rest } = r as EmbeddedDataDoc;
  void _old;
  return {
    ...rest,
    kindVersion: embeddedDataVersion(patch),
    size,
    ...(patch.length ? { patch } : {}),
  } as SourceDoc;
}

/** An engine value ({ entry } or { file }) with this patch, or without one when it's empty */
export function valueWithPatch(value: BmInputValue, patch: PatchPiece[]): BmInputValue {
  if (!('entry' in value) && !('file' in value)) return value;
  const { patch: _old, ...rest } = value as { patch?: unknown } & BmInputValue;
  void _old;
  return (patch.length ? { ...rest, patch } : rest) as BmInputValue;
}

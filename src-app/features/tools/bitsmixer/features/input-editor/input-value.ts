/**
 * An Input node's value as the manifest keeps it (DOCUMENT.md, "Sources"; task 114), and back.
 * Pure.
 *
 * - The editor's **mode** (Hex or Text) and its text's **encoding** belong to the source.
 * - **Inline** (up to 4 KiB) the bytes are readable in the manifest: as hex (`form: "hex"`), or as
 *   the text (`form: "text"`) when the editor is in Text mode and the bytes are valid in its
 *   encoding. Text in an encoding other than UTF-8 needs `kindVersion: 2` (an older BinEye would
 *   read the text as UTF-8 and get other bytes; with 2 it shows the source as needing a newer
 *   BinEye instead). Bytes in Text mode that aren't valid text stay hex, with `view: "text"`.
 * - **Embedded** (an entry), `form` is the editor's mode and `encoding` its encoding: the bytes
 *   are in the entry, with the edits made since as a `patch` over it (`kindVersion` 2, task 115).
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
import type { PatchPiece } from './patched-bytes';

export type InputMode = 'hex' | 'text';

export interface InputLook {
  mode: InputMode;
  encoding: EncodingId;
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

interface DataRef {
  kind?: unknown;
  mode?: unknown;
  form?: unknown;
  view?: unknown;
  encoding?: unknown;
  value?: unknown;
}

/** The editor's mode and encoding of a data source (Hex and UTF-8 when it says nothing) */
export function lookOf(ref: SourceDoc | undefined): InputLook {
  const r = (ref ?? {}) as DataRef;
  const mode = (r.view ?? r.form) === 'text' ? 'text' : 'hex';
  const encoding = typeof r.encoding === 'string' ? r.encoding : DEFAULT_ENCODING;
  return { mode, encoding };
}

/**
 * An inline value's bytes; null when its text's encoding isn't one this build has (the source is
 * then shown as needing a newer BinEye)
 */
export function inlineBytes(ref: InlineDataDoc): Uint8Array | null {
  if (ref.form === 'hex') return hexToBytes(ref.value);
  const e = encodingOf((ref as DataRef).encoding as string | undefined);
  // A CJK encoding before its chunk is here: the document loads it first (document.ts)
  if (!e || !e.ready) return null;
  const r = e.encode(ref.value);
  return r.ok ? r.bytes : null;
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
 * was, its size, when; task 114 fix 1). Edits keep both: the value still came from that file.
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
        ...(utf8 ? {} : { encoding: look.encoding }),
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
      ...(utf8 ? {} : { encoding: look.encoding }),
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
    ...(utf8 ? {} : { encoding: look.encoding }),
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
  const { view: _view, encoding: _encoding, ...rest } = r as DataRef & Record<string, unknown>;
  void _view;
  void _encoding;
  return {
    ...rest,
    form: look.mode,
    ...(look.encoding === DEFAULT_ENCODING ? {} : { encoding: look.encoding }),
  } as SourceDoc;
}

// ---- a patch over an entry (task 115; DOCUMENT.md, "The patch") -----------------------------

/** An embedded value's patch (none: empty) */
export function patchOfRef(ref: SourceDoc | undefined): PatchPiece[] {
  const r = ref as { kind?: unknown; mode?: unknown; patch?: unknown } | undefined;
  if (!r || r.kind !== 'data' || r.mode !== 'embedded' || !Array.isArray(r.patch)) return [];
  return r.patch as PatchPiece[];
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

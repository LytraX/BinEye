import { flushHistory, historyTyping, rewrittenRef } from '@/bitsmixer/stores/history';
import { nameHistoryEdit } from '@/bitsmixer/stores/history-hint';
/**
 * The Input node's bytes as its editor holds them (UI.md, "The value the editor holds"):
 *
 * - **In memory**, up to 1 MiB: typed bytes from the manifest, or an entry (a loaded file, typed
 *   bytes past 4 KiB) read once from the engine. Each edit is committed to the source: at once up
 *   to 4 KiB, else 300 ms after the last one (the document's own delay). Typed bytes go as hex the
 *   engine takes (`{ hex }`; past 4 KiB the document puts them in an entry). A value over an entry
 *   is a piece table over the entry's bytes, and its edits go as a **patch** over the entry, as a
 *   large value's do: an edit costs the history, the document and the engine the bytes it
 *   changed, not the value again. A step of the history over the same entry is taken from those
 *   bytes at once; the document's write of the value into a new entry moves the piece table over
 *   it.
 * - **In windows**, past 1 MiB (a loaded file, up to 16 MiB): the editor draws the engine's 64 KB
 *   windows of the node's value, as the hex view does, and its edits are a piece table over the
 *   value's entry (PatchedBytes). 300 ms after the last edit they go to the engine as a **patch**
 *   over the entry (`{ entry, patch }`): a few bytes sent, on every host the same. The
 *   source keeps the patch in the manifest, and the document folds it into a new entry past 4 KiB
 *   of edits and at every Save. Edits made while that write runs are made again over the new
 *   entry.
 *
 *   The windows are of one value, named by their `key`: a patch the engine accepted, applied over
 *   its base. The editor reads a base byte at its place in that value, and only when that value is
 *   over the editor's own base: windows of the file held before are never read as this one's. It
 *   keeps the base bytes it has read, so a commit shows no missing ones.
 *
 * The editor never holds the value as text: hex is made only for the engine's `{ hex }` of a value
 * held in memory.
 */
import i18n from 'i18next';
import { type RefObject, useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { ownerDocumentOf } from '@ui/owner-window';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { INLINE_MAX_BYTES, isEmbedded, type SourceDoc } from '@shared/format/bitsmixer/schema';
import { documents } from '@/bitsmixer/features/document/document';
import { onInputFlush } from '@/bitsmixer/features/document/input-flush';
import { engineProblemWords } from '@/bitsmixer/features/sheets/bitsmixer-sheet/engine-notice';
import { runtime } from '@/bitsmixer/engine/runtime';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { useHexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { ROW_BYTES, WINDOW_BYTES } from '@/bitsmixer/features/hex/hex-windows';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  emptyInlineSource,
  useSourceStore,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';
import { bytesToHex } from '@shared/utils/hex';
import { inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { type InputLook } from '@shared/tools/bitsmixer/input-look';
import {
  inlineRef,
  loadedFrom,
  patchOfRef,
  sharePatchPieces,
  refWithPatch,
  valueWithPatch,
  withLook,
} from '@shared/tools/bitsmixer/edit/input-value';
import {
  baseSizeOf,
  baseStretches,
  PATCH_MAX_BYTES,
  patchByteCount,
  PatchedBytes,
  valueOffsetOf,
  type BaseStretch,
  type ByteEdit,
  type PatchPiece,
} from './patched-bytes';

/** Values up to this are edited in memory; larger ones in windows */
export const MEMORY_EDIT_MAX = 1024 * 1024;
/** Commits of values past INLINE_MAX_BYTES wait this long after the last edit */
export const COMMIT_DELAY_MS = 300;
/**
 * How long a new value may wait for the engine to take it (a sync or a sheet's load to land) before
 * the field says so, with a way to try again
 */
export const ENGINE_WAIT_MS = 10_000;
/** Reads that fail on their own (an entry that can't be read) before the field says so */
export const READ_TRIES = 3;

export type InputBytesState =
  /** The bytes are here (all, or the windows as they come) */
  | 'ready'
  /** An entry being read into memory */
  | 'loading'
  /** The source has no data (missing, an error): the field says why, in the source's words */
  | 'none'
  /**
   * The value couldn't be read, or the engine didn't take it in time: `readFailure` says why,
   * and `retry` waits and reads again
   */
  | 'failed'
  /**
   * The node names a source the document doesn't hold: an empty value to type
   * into; the first edit gives the node a new, empty inline source
   */
  | 'absent';

export interface InputBytes {
  state: InputBytesState;
  bytes: PatchedBytes | null;
  /** Changes with every edit and every window that arrives: the view redraws on it */
  version: number;
  /** Read in windows (a large value) */
  windowed: boolean;
  /** A commit failed: why, in words */
  failure: string | null;
  /** Why the value couldn't be read (the state `failed`), in words */
  readFailure: string | null;
  /** After a failed read: waits for the engine and reads again */
  retry(): void;
  /** Call after editing `bytes`: commits now or soon */
  edited(): void;
  /** Commits what's waiting now (leaving the field) */
  flush: () => void;
  /** The rows on screen, so the windows under them are read (a large value) */
  setView: (firstRow: number, rows: number, rowBytes: number) => void;
  /** The Hex | Text switch and the encoding: the source's look, its bytes unchanged */
  setLook(look: InputLook): void;
  /**
   * All the bytes replaced at once, as one step of the sheet's undo of its own (named `action`),
   * with this look (a value in memory)
   */
  replaceAll(bytes: Uint8Array, look: InputLook, action: string): void;
}

interface Held {
  sourceId: string;
  loads: number;
  bytes: PatchedBytes;
  windowed: boolean;
  /** The reference this editor last wrote: a change to it from elsewhere takes the bytes again */
  own: SourceDoc | null;
  /**
   * A value in memory over an entry (or a picked file): the engine value of the base its bytes
   * are a piece table over (JSON, as `base`). Its edits are committed as a patch over that base,
   * and a step of the history over the same base is taken from it at once
   */
  over?: string;
  // A large value's (windowed):
  /** Its base's size (the entry's) */
  baseSize?: number;
  /** The engine value of its base, without a patch (JSON): which base the engine reads */
  base?: string;
  /** The patch last committed (or the one it started from) */
  sent?: PatchPiece[];
  /**
   * The engine values that are its base, without a patch (`baseIn`): the entry in each container
   * it was read from since, and the picked file it was copied from
   */
  bases?: Set<string>;
  /**
   * After a fold: the value the engine reads until it takes the new entry (its `bases` and its
   * patch, JSON). It has the same bytes, laid out over this base by `here`
   */
  before?: { bases: ReadonlySet<string>; patch: string; here: PatchPiece[] };
  /** Where the base's stretches are in the value of this key, when the windows are of that one */
  shown?: { key: string; stretches: BaseStretch[] };
  /** The base bytes read so far, by 4 KiB block: they never change for one base */
  cache?: Map<number, { bytes: Uint8Array; known: Uint8Array }>;
}

/**
 * The sources a node took for one the document didn't hold, by the new id: the old id. The Input
 * node keys its field by the old one, so the first keystroke doesn't make a new
 * field (the caret stays)
 */
export const adoptedSources = new Map<string, string>();

/** The base's blocks the editor keeps (1 MiB): what's on screen, and around it */
const CACHE_BLOCK = 4096;
const CACHE_BLOCKS = 256;

/**
 * An engine value without its patch, as text: two values of one base compare equal. An entry is
 * known by its name and mask, not by the container it's read from: an entry is written once, and
 * a Save only moves where it's read from
 */
function baseKey(v: BmInputValue | null | undefined): string {
  if (!v) return '';
  const { patch: _patch, ...rest } = v as { patch?: unknown } & BmInputValue;
  void _patch;
  if ('entry' in rest) {
    const { doc: _doc, ...entry } = rest.entry;
    void _doc;
    return JSON.stringify({ ...rest, entry });
  }
  return JSON.stringify(rest);
}

/**
 * An engine value without its patch, as text, with the container its entry is read from: entries
 * of two documents can have one name
 */
function baseIn(v: BmInputValue): string {
  return JSON.stringify({ ...v, patch: undefined });
}

/**
 * An engine value as text, with its patch, without the container its entry is read from: the
 * engine holds the value the source names exactly when these are equal
 */
function valueKey(v: BmInputValue | null | undefined): string {
  if (!v) return '';
  if (!('entry' in v)) return JSON.stringify(v);
  const { doc: _doc, ...entry } = v.entry;
  void _doc;
  return JSON.stringify({ ...v, entry });
}

/** The engine's refusal of the node's value, in words */
function refusedWords(why: { key: string; values: Record<string, string> }): string {
  return i18n.t('tools.bitsmixer.nodes.input.refused', { message: errorText(why) });
}

/** A read's failure, in words: the engine's when it said why */
export function readWords(error: unknown): string {
  const { problem } = useEngineStore.getState();
  let message = error instanceof Error ? error.message : String(error);
  if (error instanceof BmError && error.key)
    message = errorText({ key: error.key, values: error.values ?? {} });
  else if (error instanceof BmError && error.code === 'engine-gone')
    message = problem
      ? engineProblemWords(i18n.t.bind(i18n), problem)
      : i18n.t('tools.bitsmixer.engineState.failing');
  return i18n.t('tools.bitsmixer.nodes.input.readFailed', { message });
}

/**
 * While `active`, changes at each of the engine's sync events: what waits for the engine renders
 * again. `taken` is checked once more on listening: a sync event between the render and then
 * would be missed
 */
function useSyncTick(active: boolean, taken: () => boolean): number {
  const [tick, bump] = useReducer((v: number) => v + 1, 0);
  const takenRef = useRef(taken);
  takenRef.current = taken;
  useEffect(() => {
    if (!active) return;
    const off = runtime.onSyncChange(bump);
    if (takenRef.current()) bump();
    return off;
  }, [active]);
  return tick;
}

/** Whether the engine's value is the source's whole value (its patch too) */
function sameValueAs(sourceId: string) {
  return (ev: BmInputValue) =>
    valueKey(ev) === valueKey(useSourceStore.getState().sources[sourceId]?.value);
}

/** Whether the engine's value is over the source's base (its patch aside) */
function sameBaseAs(sourceId: string) {
  return (ev: BmInputValue) =>
    baseKey(ev) === baseKey(useSourceStore.getState().sources[sourceId]?.value);
}

/** An engine value over a base the editor can patch: an entry, or a picked file not yet written */
function isPatchable(v: BmInputValue | null | undefined): v is BmInputValue {
  return !!v && ('entry' in v || 'file' in v);
}

/**
 * The document's rewrite of a reference that keeps its bytes and its base: the same entry with
 * the same patch, now with its hash, or read from the entry instead of the picked file it was
 * copied from
 */
function sameEntry(own: SourceDoc | null, next: SourceDoc): boolean {
  if (!own || !isEmbedded(own) || !isEmbedded(next) || own.entry !== next.entry) return false;
  return JSON.stringify(patchOfRef(own)) === JSON.stringify(patchOfRef(next));
}

/** The editor follows the document's rewrite of its reference: the same bytes, the new base form */
function adopt(h: Held, next: SourceRuntime): void {
  h.own = next.ref;
  if (h.windowed) h.base = baseKey(next.value);
  else if (h.over !== undefined) h.over = baseKey(next.value);
}

/** The bytes the reference this editor last wrote names, from its base (a value in memory) */
function committedBytes(h: Held): Uint8Array | null {
  const own = h.own as { mode?: string } | null;
  if (!own) return null;
  if (own.mode === 'inline') return inlineBytes(own as Parameters<typeof inlineBytes>[0]);
  return h.over !== undefined ? h.bytes.withPatch(patchOfRef(h.own ?? undefined)).toBytes() : null;
}

/**
 * A value in memory, once the document wrote the bytes this editor committed under a new
 * reference (typed bytes moved into an entry, a patch folded into a new one): the piece table goes
 * over the new entry, with the edits not committed yet. False when it can't (a fold that left part
 * of a patch): the bytes are read again
 */
function rebase(h: Held, next: SourceRuntime): boolean {
  if (!isEmbedded(next.ref) || patchOfRef(next.ref).length || !next.value) return false;
  const base = committedBytes(h);
  if (!base || base.length !== next.size) return false;
  const now = h.bytes.toBytes();
  const bytes = PatchedBytes.of(base);
  if (now) bytes.setBytes(now);
  h.bytes = bytes;
  h.over = baseKey(next.value);
  return true;
}

/** A windowed value's typed bytes the document moved into an entry: the same bytes */
function movedIntoEntry(own: SourceDoc | null, next: SourceDoc, size: number | null, held: number) {
  const o = own as { mode?: string; kind?: string } | null;
  return o?.kind === 'data' && o.mode === 'inline' && isEmbedded(next) && size === held;
}

/** The value's size a reference names */
function sizeOfRef(ref: SourceDoc | null): number | undefined {
  return (ref as { size?: number } | null)?.size;
}

/** Where the value of this key has the base's bytes; undefined when it's not over this base */
function placesIn(h: Held, nodeId: string, key: string | undefined): Held['shown'] {
  const value = runtime.inputUnder(nodeId, key);
  if (!value || key === undefined) return undefined;
  const base = baseIn(value);
  let patch = (value as { patch?: PatchPiece[] }).patch ?? [];
  if (!h.bases?.has(base)) {
    if (!h.before?.bases.has(base) || h.before.patch !== JSON.stringify(patch)) return undefined;
    patch = h.before.here;
  }
  return { key, stretches: baseStretches(h.baseSize ?? 0, patch) };
}

/** `fieldRef`: the field the bytes are typed in, in whichever window it's drawn */
export function useInputBytes(
  nodeId: string,
  sourceId: string,
  look: InputLook,
  fieldRef?: RefObject<HTMLElement | null>
): InputBytes {
  const src = useSourceStore(s => s.sources[sourceId]);
  const loads = useSheetStore(s => s.loads);
  const [version, bump] = useReducer((v: number) => v + 1, 0);
  const held = useRef<Held | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lookRef = useRef(look);
  lookRef.current = look;

  const ready = src?.state === 'ready' && src.value !== null;
  // Not in the document at all: typed into from nothing
  const absent = !src;
  const size = src?.size ?? 0;
  const ref = src?.ref;
  const inline = ref && (ref as { mode?: string }).mode === 'inline';
  const windowed = ready && !inline && size > MEMORY_EDIT_MAX;

  // The windows a large value is drawn from (none for a value in memory)
  const [view, setViewState] = useState({ firstRow: 0, rows: 8 });
  const windows = useHexWindows(windowed ? nodeId : null, view);
  const windowsRef = useRef(windows);
  windowsRef.current = windows;
  // A read that failed or a value the engine didn't take: why, for which reference (another one
  // starts afresh); Try again clears it and waits again. A value not taken in time is still
  // waited for: the line goes once the engine has it
  const [readFailed, setReadFailed] = useState<{
    ref: SourceDoc;
    text: string;
    notTaken?: boolean;
  } | null>(null);
  const [tries, nextTry] = useReducer((v: number) => v + 1, 0);
  const failedNow = readFailed && readFailed.ref === ref ? readFailed : null;
  const readFailure = failedNow?.text ?? null;
  const notTaken = !!failedNow?.notTaken;

  // Which bytes the editor holds: taken again when the source changes from elsewhere
  const h = held.current;
  const same = h !== null && h.sourceId === sourceId && h.loads === loads;
  // Only the document's own writes give the bytes this editor committed a new reference: any
  // other change (an undo to a value of the same size) takes the bytes again. The bytes and the
  // edits not committed yet stay, so a write never costs the caret or a key typed meanwhile
  const rewritten =
    same && h.own !== null && ref !== undefined && ref !== h.own && rewrittenRef(h.own) === ref;
  // A value in memory that grew past what is edited there stays in it while the engine is behind or
  // an edit waits to be committed: its windows can't show those edits yet
  const grown =
    same &&
    windowed &&
    !h.windowed &&
    h.over !== undefined &&
    (timer.current !== null || runtime.inputSent(nodeId, sameBaseAs(sourceId)) !== 'sent');
  const keep =
    same &&
    ((absent && h.own === null) ||
      (ready &&
        ref !== undefined &&
        (h.windowed === windowed || grown) &&
        (ref === h.own ||
          (rewritten &&
            (sameEntry(h.own, ref) ||
              (h.windowed
                ? movedIntoEntry(h.own, ref, src?.size ?? null, h.bytes.length)
                : rebase(h, src)))))));
  if (h && src && keep && ref !== h.own) adopt(h, src);
  if (!keep) {
    held.current = null;
    if (absent) {
      held.current = {
        sourceId,
        loads,
        bytes: PatchedBytes.of(new Uint8Array(0)),
        windowed: false,
        own: null,
      };
    } else if (ready && ref && inline) {
      const b = inlineBytes(ref as Parameters<typeof inlineBytes>[0]);
      if (b) {
        held.current = {
          sourceId,
          loads,
          bytes: PatchedBytes.of(b),
          windowed: false,
          own: ref,
        };
      }
    } else if (
      ready &&
      ref &&
      windowed &&
      !readFailure &&
      // The engine's windows are of the base the source names: a fold's new entry holds the same
      // value as the one before, any other base is waited for (its sync, the sheet's load)
      ((h && rewritten && h.windowed) || runtime.inputSent(nodeId, sameBaseAs(sourceId)) === 'sent')
    ) {
      // The document's write gave the committed value a new entry (a fold): the same bytes, so
      // the edits made since that commit, still waiting on the delay, are made again over it
      const again = h && rewritten && h.windowed && sizeOfRef(h.own) === size;
      held.current = windowedOver(src, loads, (again && h.bytes.journal) || [], again ? h : null);
    } else if (
      ready &&
      ref &&
      same &&
      !h.windowed &&
      h.over !== undefined &&
      h.over === baseKey(src?.value)
    ) {
      // Another version over the same base (an undo, a redo): taken from the base at once, when
      // the base bytes it keeps are all here
      const bytes = h.bytes.withPatch(patchOfRef(ref));
      if (bytes.length === size && bytes.isKnown(0, size)) held.current = { ...h, bytes, own: ref };
    }
  }
  // The windows are of another value than at the last drawing: the base's places in that one
  const hw = held.current;
  if (hw?.windowed) {
    if (src?.value) hw.bases?.add(baseIn(src.value));
    if (!hw.shown || hw.shown.key !== windows.key) hw.shown = placesIn(hw, nodeId, windows.key);
  }

  // Only a field waiting for the engine to take its value renders at its sync events: a large
  // one (its windows would be another value's), or one whose value wasn't taken in time
  const awaiting =
    ready &&
    !!ref &&
    !inline &&
    held.current === null &&
    (windowed ? !failedNow || notTaken : notTaken);
  const syncTick = useSyncTick(
    awaiting,
    () =>
      runtime.inputSent(nodeId, windowed ? sameBaseAs(sourceId) : sameValueAs(sourceId)) !==
      'waiting'
  );
  useEffect(() => {
    if (!notTaken || !ref) return;
    const sent = runtime.inputSent(nodeId, windowed ? sameBaseAs(sourceId) : sameValueAs(sourceId));
    if (sent === 'sent') setReadFailed(null);
    else if (typeof sent === 'object') setReadFailed({ ref, text: refusedWords(sent.refused) });
  }, [notTaken, ref, nodeId, sourceId, windowed, syncTick]);

  /**
   * A large value's piece table over the entry `s` names, with the edits the source keeps (its
   * patch) as its start, then `edits` made again over it. `folded`: what held the same bytes
   * before the document's write gave them this entry
   */
  function windowedOver(
    s: SourceRuntime,
    at: number,
    edits: readonly ByteEdit[],
    folded: Held | null
  ): Held {
    const patch = patchOfRef(s.ref);
    const baseSize = baseSizeOf(s.size ?? 0, patch);
    const hh: Held = {
      sourceId,
      loads: at,
      bytes: PatchedBytes.of(new Uint8Array(0)),
      windowed: true,
      own: s.ref,
      baseSize,
      base: baseKey(s.value),
      sent: patch,
      bases: new Set(s.value ? [baseIn(s.value)] : []),
      ...(folded?.bases && {
        before: { bases: folded.bases, patch: JSON.stringify(folded.sent ?? []), here: patch },
      }),
      cache: new Map(),
    };
    hh.shown = placesIn(hh, nodeId, windowsRef.current.key);
    hh.bytes = new PatchedBytes(baseSize, i => readBase(hh, i), patch);
    hh.bytes.journal = [];
    for (const e of edits) hh.bytes.replace(e.at, e.count, e.bytes);
    if (folded) hh.bytes.half = folded.bytes.half;
    return hh;
  }
  const windowedOverRef = useRef(windowedOver);
  windowedOverRef.current = windowedOver;

  /** A base byte: kept from before, or read from the windows at its place in their value */
  function readBase(hh: Held, i: number): number | undefined {
    const block = Math.floor(i / CACHE_BLOCK);
    const k = i % CACHE_BLOCK;
    const cache = hh.cache as Map<number, { bytes: Uint8Array; known: Uint8Array }>;
    const c = cache.get(block);
    if (c && c.known[k]) return c.bytes[k];
    if (!hh.shown) return undefined;
    const v = valueOffsetOf(hh.shown.stretches, i);
    if (v === undefined) return undefined;
    const w = windowsRef.current.window(Math.floor(v / WINDOW_BYTES), hh.shown.key);
    const j = v % WINDOW_BYTES;
    if (!w || j >= w.byteLength) return undefined;
    const b = w[j];
    let e = c;
    if (!e) {
      e = { bytes: new Uint8Array(CACHE_BLOCK), known: new Uint8Array(CACHE_BLOCK) };
      cache.set(block, e);
      if (cache.size > CACHE_BLOCKS) cache.delete(cache.keys().next().value as number);
    }
    e.bytes[k] = b;
    e.known[k] = 1;
    return b;
  }

  // An entry up to 1 MiB: read whole, once, into memory
  const needsLoad = ready && !inline && !windowed && held.current === null;
  useEffect(() => {
    if (!needsLoad || !ref || readFailure) return;
    let cancelled = false;
    let wakeNow: (() => void) | null = null;
    setLoading(true);
    const want = ref;
    // The engine reads the node's value as the source store has it (the graph's projection passes
    // it on unchanged): the whole value, its patch too, so the bytes are laid out by the patch
    // they were made with
    const same = sameValueAs(sourceId);
    const until = Date.now() + ENGINE_WAIT_MS;
    /** Until the engine's next sync event, or `ms` */
    const wake = (ms: number) =>
      new Promise<void>(resolve => {
        const done = () => {
          off();
          clearTimeout(t);
          wakeNow = null;
          resolve();
        };
        const off = runtime.onSyncChange(done);
        const t = setTimeout(done, ms);
        wakeNow = done;
      });
    const fail = (text: string, notTaken = false) => {
      if (cancelled) return;
      setLoading(false);
      setReadFailed({ ref: want, text, notTaken });
    };
    void (async () => {
      let errors = 0;
      while (!cancelled) {
        // The engine still holds another value for the node (a sync or the sheet's load not
        // landed): its window would be that value's bytes. Waited for on the engine's events
        const sent = runtime.inputSent(nodeId, same);
        if (typeof sent === 'object') return fail(refusedWords(sent.refused));
        if (sent === 'waiting') {
          const left = until - Date.now();
          if (left <= 0) return fail(i18n.t('tools.bitsmixer.nodes.input.notTaken'), true);
          await wake(left);
          continue;
        }
        try {
          const client = await runtime.ensureClient({ now: true });
          const w = await client.request(nodeId, undefined, 0, Math.max(1, size), {
            priority: 10,
          }).result;
          if (cancelled) return;
          const now = useSourceStore.getState().sources[sourceId];
          if (now?.ref !== want) return;
          // The engine may have taken another value while the read ran: read again
          if (runtime.inputSent(nodeId, same) !== 'sent') continue;
          // The value is the base with the source's patch applied: the piece table goes over the
          // base, reading each of its bytes at its place in the value, so a commit is a patch
          const value = w.bytes.slice(0, size);
          const patch = patchOfRef(want);
          const baseSize = baseSizeOf(size, patch);
          const stretches = baseStretches(baseSize, patch);
          held.current = {
            sourceId,
            loads: useSheetStore.getState().loads,
            bytes: patch.length
              ? new PatchedBytes(
                  baseSize,
                  i => {
                    const v = valueOffsetOf(stretches, i);
                    return v === undefined ? undefined : value[v];
                  },
                  patch
                )
              : PatchedBytes.of(value),
            windowed: false,
            own: want,
            over: baseKey(now.value),
          };
          setLoading(false);
          bump();
          return;
        } catch (error) {
          if (cancelled) return;
          // Cancelled by an edit, or the engine restarting: read again once it's back, within the
          // same wait. Any other failure is the read's own: a few tries, then the field says why
          const passing =
            error instanceof BmError && ['cancelled', 'stale', 'engine-gone'].includes(error.code);
          if (passing) {
            const left = until - Date.now();
            if (left <= 0) return fail(readWords(error));
            await wake(Math.min(left, 500));
            continue;
          }
          if (++errors >= READ_TRIES) return fail(readWords(error));
          await wake(250 * errors);
        }
      }
    })();
    return () => {
      cancelled = true;
      wakeNow?.();
    };
  }, [needsLoad, nodeId, sourceId, ref, size, readFailure, tries]);

  // A large value waits for the engine to read its base (above): past the wait, or when the
  // engine refused it, the field says so
  const windowWaiting = ready && windowed && held.current === null && !readFailure;
  const waitSince = useRef<{ ref: SourceDoc | undefined; tries: number; at: number } | null>(null);
  useEffect(() => {
    if (!windowWaiting || !ref) {
      waitSince.current = null;
      return;
    }
    if (waitSince.current?.ref !== ref || waitSince.current.tries !== tries)
      waitSince.current = { ref, tries, at: Date.now() };
    const sent = runtime.inputSent(nodeId, sameBaseAs(sourceId));
    if (typeof sent === 'object') {
      setReadFailed({ ref, text: refusedWords(sent.refused) });
      return;
    }
    const left = waitSince.current.at + ENGINE_WAIT_MS - Date.now();
    const t = setTimeout(
      () =>
        setReadFailed({
          ref,
          text: i18n.t('tools.bitsmixer.nodes.input.notTaken'),
          notTaken: true,
        }),
      Math.max(0, left)
    );
    return () => clearTimeout(t);
  }, [windowWaiting, ref, nodeId, sourceId, syncTick, tries]);

  const retry = useCallback(() => {
    setReadFailed(null);
    nextTry();
  }, []);

  const commitMemory = useCallback(() => {
    const hh = held.current;
    if (!hh || hh.windowed) return;
    const store = useSourceStore.getState();
    const cur = store.sources[hh.sourceId];
    // The document's write may land before the field renders again (a commit due meanwhile)
    if (
      cur &&
      cur.ref !== hh.own &&
      hh.own &&
      rewrittenRef(hh.own) === cur.ref &&
      sameEntry(hh.own, cur.ref)
    )
      adopt(hh, cur);
    // Over the entry the source still reads: the edits go as a patch over it, in the reference
    // and the engine's value, so neither the document nor the history keeps the value again. A
    // value within the inline limit goes inline, as typed bytes do
    if (
      cur &&
      isPatchable(cur.value) &&
      isEmbedded(cur.ref) &&
      hh.over !== undefined &&
      baseKey(cur.value) === hh.over &&
      hh.bytes.length > INLINE_MAX_BYTES
    ) {
      const patch = sharePatchPieces(hh.bytes.toPatch(), patchOfRef(cur.ref));
      if (patchByteCount(patch) <= PATCH_MAX_BYTES) {
        const next = refWithPatch(withLook(cur.ref, lookRef.current), patch, hh.bytes.length);
        hh.own = next;
        store.put(hh.sourceId, {
          ...cur,
          ref: next,
          value: valueWithPatch(cur.value, patch),
          size: hh.bytes.length,
        });
        return;
      }
    }
    // Typed bytes, a value within the inline limit, or an edit past what a patch holds: the value,
    // as hex
    const bytes = hh.bytes.toBytes();
    if (!bytes) return;
    if (!cur) {
      // The node's source isn't in the document: the first edit gives it a new,
      // empty inline source, then the bytes typed. Nothing of the old one is guessed
      if (hh.own !== null) return;
      const id = emptyInlineSource(lookRef.current.mode);
      const next = inlineRef(id, bytes, lookRef.current);
      adoptedSources.set(id, hh.sourceId);
      hh.sourceId = id;
      hh.own = next;
      store.put(id, {
        ref: next,
        state: 'ready',
        value: { hex: bytesToHex(bytes) },
        size: bytes.length,
      });
      useSheetStore.getState().setSource(nodeId, id);
      return;
    }
    const next = inlineRef(hh.sourceId, bytes, lookRef.current, loadedFrom(cur.ref));
    documents.forget(hh.sourceId);
    hh.own = next;
    store.put(hh.sourceId, {
      ref: next,
      state: 'ready',
      value: { hex: bytesToHex(bytes) },
      size: bytes.length,
    });
  }, [nodeId]);

  /**
   * A large value's edits to the engine: the piece table as a patch over the entry, in the
   * source's reference (the manifest keeps it) and in its value (`{ entry, patch }`)
   */
  const commitWindowed = useCallback(() => {
    let hh = held.current;
    if (!hh || !hh.windowed) return;
    const store = useSourceStore.getState();
    const cur = store.sources[sourceId];
    if (!cur || !cur.value) return;
    // The source names another base since the field last rendered: a patch made over the old one
    // would be wrong over it. When it's the document's fold of what was committed (the same
    // bytes), the edits since are made again over the new entry and committed, so they're kept
    // when the field leaves before it renders again; any other base, they wait for the render
    if (baseKey(cur.value) !== hh.base) {
      if (!hh.own || rewrittenRef(hh.own) !== cur.ref || sizeOfRef(hh.own) !== cur.size) return;
      hh = windowedOverRef.current(cur, hh.loads, hh.bytes.journal ?? [], hh);
      held.current = hh;
    }
    const patch = sharePatchPieces(hh.bytes.toPatch(), patchOfRef(cur.ref));
    // From here the edits are those of the reference the source names
    hh.bytes.journal = [];
    if (JSON.stringify(patch) === JSON.stringify(patchOfRef(cur.ref))) return;
    // Past the engine's limit (a paste of MiBs) the engine keeps the value it has until the
    // document folds the patch, at its next write, in steps
    setFailure(
      patchByteCount(patch) > PATCH_MAX_BYTES
        ? i18n.t('tools.bitsmixer.nodes.input.largeEdit')
        : null
    );
    const next = refWithPatch(cur.ref, patch, hh.bytes.length);
    hh.own = next;
    hh.sent = patch;
    store.put(sourceId, {
      ...cur,
      ref: next,
      value: valueWithPatch(cur.value, patch),
      size: hh.bytes.length,
    });
  }, [sourceId]);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      if (held.current?.windowed) commitWindowed();
      else commitMemory();
    }
  }, [commitMemory, commitWindowed]);

  const edited = useCallback(() => {
    const { activeElement } = ownerDocumentOf(fieldRef?.current);
    if (activeElement) historyTyping(activeElement, flush);
    bump();
    const hh = held.current;
    if (!hh) return;
    if (!hh.windowed && hh.bytes.length <= INLINE_MAX_BYTES) {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      commitMemory();
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (held.current?.windowed) commitWindowed();
      else commitMemory();
    }, COMMIT_DELAY_MS);
  }, [commitMemory, commitWindowed, flush, fieldRef]);

  // Edits made again over a new base with no commit waiting (one came due before the move):
  // committed after the delay, as typed ones are
  useEffect(() => {
    const hh = held.current;
    if (!hh?.windowed || !hh.bytes.journal?.length || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      commitWindowed();
    }, COMMIT_DELAY_MS);
  });

  // Leaving (the node deleted, the tool left): what's waiting is committed. The document commits
  // it too before it writes (a fold, a save)
  useEffect(() => {
    const off = onInputFlush(flush, () => timer.current !== null);
    return () => {
      off();
      flush();
    };
  }, [flush]);

  const setView = useCallback((firstRow: number, rows: number, rowBytes: number) => {
    // The windows are planned in the hex view's 16-byte rows
    const first = Math.floor((firstRow * rowBytes) / ROW_BYTES);
    const count = Math.ceil((rows * rowBytes) / ROW_BYTES) + 1;
    setViewState(v =>
      v.firstRow === first && v.rows === count ? v : { firstRow: first, rows: count }
    );
  }, []);

  const setLook = useCallback(
    (next: InputLook) => {
      flush();
      const store = useSourceStore.getState();
      const cur = store.sources[sourceId];
      if (!cur) {
        // Not in the document: Hex or Text is an edit too, the new source's look
        const hh = held.current;
        if (!hh || hh.own !== null) return;
        const id = emptyInlineSource(next.mode);
        const r = inlineRef(id, new Uint8Array(0), next);
        adoptedSources.set(id, hh.sourceId);
        hh.sourceId = id;
        hh.own = r;
        lookRef.current = next;
        store.put(id, { ref: r, state: 'ready', value: { hex: '' }, size: 0 });
        useSheetStore.getState().setSource(nodeId, id);
        return;
      }
      const r = withLook(cur.ref, next);
      if (held.current) held.current.own = r;
      lookRef.current = next;
      store.patch(sourceId, { ref: r });
    },
    [flush, sourceId, nodeId]
  );

  const replaceAll = useCallback(
    (next: Uint8Array, look: InputLook, action: string) => {
      const hh = held.current;
      if (!hh || hh.windowed) return;
      // What was typed before is a step of its own
      flush();
      flushHistory();
      nameHistoryEdit(action);
      hh.bytes.setBytes(next);
      lookRef.current = look;
      bump();
      commitMemory();
    },
    [flush, commitMemory]
  );

  const state: InputBytesState = absent
    ? 'absent'
    : !ready
      ? 'none'
      : held.current
        ? 'ready'
        : readFailure
          ? 'failed'
          : loading || needsLoad || windowed
            ? 'loading'
            : 'none';

  return {
    state,
    bytes: held.current?.bytes ?? null,
    // Both only grow, so their sum changes whenever either does
    version: version + windows.version,
    windowed,
    failure,
    readFailure,
    retry,
    edited,
    flush,
    setView,
    setLook,
    replaceAll,
  };
}

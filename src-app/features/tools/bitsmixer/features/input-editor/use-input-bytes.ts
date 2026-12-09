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
 *   The windows are of the value the engine has, the patch it last accepted applied, so the editor
 *   reads a base byte at its place in that value. It switches to a new patch's places only when
 *   the windows are read again after the engine took it (their `epoch`), and keeps the base bytes
 *   it has read meanwhile, so a commit never shows wrong or missing bytes.
 *
 * The editor never holds the value as text: hex is made only for the engine's `{ hex }` of a value
 * held in memory.
 */
import i18n from 'i18next';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { INLINE_MAX_BYTES, isEmbedded, type SourceDoc } from '@shared/format/bitsmixer/schema';
import { documents, onInputFlush } from '@/bitsmixer/features/document/document';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useHexWindows } from '@/bitsmixer/features/hex/use-hex-windows';
import { ROW_BYTES, WINDOW_BYTES } from '@/bitsmixer/features/hex/hex-windows';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  emptyInlineSource,
  useSourceStore,
  type SourceRuntime,
} from '@/bitsmixer/stores/source-store';
import { bytesToHex, inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import {
  inlineRef,
  loadedFrom,
  patchOfRef,
  sharePatchPieces,
  refWithPatch,
  valueWithPatch,
  withLook,
  type InputLook,
} from './input-value';
import {
  baseSizeOf,
  baseStretches,
  PATCH_MAX_BYTES,
  patchByteCount,
  PatchedBytes,
  valueOffsetOf,
  type BaseStretch,
  type PatchPiece,
} from './patched-bytes';

/** Values up to this are edited in memory; larger ones in windows */
export const MEMORY_EDIT_MAX = 1024 * 1024;
/** Commits of values past INLINE_MAX_BYTES wait this long after the last edit */
export const COMMIT_DELAY_MS = 300;

export type InputBytesState =
  /** The bytes are here (all, or the windows as they come) */
  | 'ready'
  /** An entry being read into memory */
  | 'loading'
  /** The source has no data (missing, an error): the field says why, in the source's words */
  | 'none'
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
  /** Call after editing `bytes`: commits now or soon */
  edited(): void;
  /** Commits what's waiting now (leaving the field) */
  flush(): void;
  /** The rows on screen, so the windows under them are read (a large value) */
  setView(firstRow: number, rows: number, rowBytes: number): void;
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
   * Where the base's stretches are in the value the windows are of, since which epoch, and the
   * patch they come from (JSON)
   */
  shown?: { epoch: number; stretches: BaseStretch[]; patch: string };
  /**
   * Whether the engine still has that patch: only then is a window's byte known to be the base's
   * at its place, and kept. A commit the engine took since (its windows may come before they're
   * read again) is read but not kept
   */
  settled?: boolean;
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

/** The engine's patch over this base, or null when the engine reads another base */
function enginePatch(h: Held, nodeId: string): PatchPiece[] | null {
  const ev = runtime.engineInput(nodeId);
  return ev && baseKey(ev) === h.base ? ((ev as { patch?: PatchPiece[] }).patch ?? []) : null;
}

/** Where the windows' value has the base's bytes: the engine's patch, when it reads this base */
function placesOf(h: Held, nodeId: string, epoch: number): NonNullable<Held['shown']> {
  const patch = enginePatch(h, nodeId) ?? h.sent ?? [];
  return { epoch, stretches: baseStretches(h.baseSize ?? 0, patch), patch: JSON.stringify(patch) };
}

export function useInputBytes(nodeId: string, sourceId: string, look: InputLook): InputBytes {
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

  // Which bytes the editor holds: taken again when the source changes from elsewhere
  const h = held.current;
  const same = h !== null && h.sourceId === sourceId && h.loads === loads;
  // Only the document's own writes give the bytes this editor committed a new reference: any
  // other change (an undo to a value of the same size) takes the bytes again. The bytes and the
  // edits not committed yet stay, so a write never costs the caret or a key typed meanwhile
  const rewritten =
    same && h.own !== null && ref !== undefined && ref !== h.own && rewrittenRef(h.own) === ref;
  const keep =
    same &&
    ((absent && h.own === null) ||
      (ready &&
        ref !== undefined &&
        h.windowed === windowed &&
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
    } else if (ready && ref && windowed) {
      // Over the entry, with the edits the source keeps (its patch) as the piece table's start
      const patch = patchOfRef(ref);
      const baseSize = baseSizeOf(size, patch);
      const hh: Held = {
        sourceId,
        loads,
        bytes: PatchedBytes.of(new Uint8Array(0)),
        windowed: true,
        own: ref,
        baseSize,
        base: baseKey(src?.value),
        sent: patch,
        cache: new Map(),
      };
      hh.shown = placesOf(hh, nodeId, windows.epoch);
      hh.bytes = new PatchedBytes(baseSize, i => readBase(hh, i), patch);
      hh.bytes.journal = [];
      // The document's write gave the committed value a new entry (a fold): the same bytes, so
      // the edits made since that commit, still waiting on the delay, are made again over it
      if (h && rewritten && h.windowed && sizeOfRef(h.own) === size) {
        for (const e of h.bytes.journal ?? []) hh.bytes.replace(e.at, e.count, e.bytes);
      }
      held.current = hh;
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
  // The windows were read again (the engine took a new value): the base's places in it now
  const hw = held.current;
  if (hw?.windowed && hw.shown && hw.shown.epoch !== windows.epoch) {
    hw.shown = placesOf(hw, nodeId, windows.epoch);
  }
  if (hw?.windowed && hw.shown) {
    // Each window that arrives renders again, after the engine took whatever it's of
    const now = enginePatch(hw, nodeId);
    hw.settled = now !== null && JSON.stringify(now) === hw.shown.patch;
  }

  /** A base byte: kept from before, or read from the windows at its place in the value */
  function readBase(hh: Held, i: number): number | undefined {
    const block = Math.floor(i / CACHE_BLOCK);
    const k = i % CACHE_BLOCK;
    const cache = hh.cache as Map<number, { bytes: Uint8Array; known: Uint8Array }>;
    const c = cache.get(block);
    if (c && c.known[k]) return c.bytes[k];
    const v = valueOffsetOf(hh.shown?.stretches ?? [], i);
    if (v === undefined) return undefined;
    const w = windowsRef.current.window(Math.floor(v / WINDOW_BYTES));
    const j = v % WINDOW_BYTES;
    if (!w || j >= w.byteLength) return undefined;
    const b = w[j];
    if (!hh.settled) return b;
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
    if (!needsLoad || !ref) return;
    let cancelled = false;
    setLoading(true);
    const want = ref;
    // The engine reads the node's value as the source store has it (the graph's projection
    // passes it on unchanged), so another base there is a sync not sent yet, never for good
    const sent = () => {
      const ev = runtime.engineInput(nodeId);
      return !ev || baseKey(ev) === baseKey(useSourceStore.getState().sources[sourceId]?.value);
    };
    void (async () => {
      for (let attempt = 0; !cancelled; attempt++) {
        try {
          const client = await runtime.ensureClient();
          // The engine still reads another base for the node: its window would be the old
          // value's bytes, cut to the new size. The field waits, in its loading look, as long as
          // that lasts
          if (!sent()) throw new Error('not sent yet');
          const w = await client.request(nodeId, undefined, 0, Math.max(1, size), {
            priority: 10,
          }).result;
          if (cancelled) return;
          const now = useSourceStore.getState().sources[sourceId];
          if (now?.ref !== want) return;
          // The engine may have gone back to another base while the read ran: read again
          if (!sent()) throw new Error('not sent yet');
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
        } catch {
          // The engine hasn't the node's new value yet (stale, a restart): again shortly, less
          // often the longer it takes
          await new Promise(r =>
            setTimeout(r, Math.min(1000, 150 * (1 + Math.floor(attempt / 10))))
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [needsLoad, nodeId, sourceId, ref, size]);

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
    const hh = held.current;
    if (!hh || !hh.windowed) return;
    const store = useSourceStore.getState();
    const cur = store.sources[sourceId];
    if (!cur || !cur.value) return;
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
    if (document.activeElement) historyTyping(document.activeElement, flush);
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
  }, [commitMemory, commitWindowed, flush]);

  // Leaving (the node deleted, the tool left): what's waiting is committed. The document commits
  // it too before it writes (a fold, a save)
  useEffect(() => {
    const off = onInputFlush(flush);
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
        : loading || needsLoad
          ? 'loading'
          : 'none';

  return {
    state,
    bytes: held.current?.bytes ?? null,
    // Both only grow, so their sum changes whenever either does
    version: version + windows.version,
    windowed,
    failure,
    edited,
    flush,
    setView,
    setLook,
    replaceAll,
  };
}

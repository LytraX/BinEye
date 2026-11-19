/**
 * The Input node's bytes as its editor holds them (UI.md, "The Input node's editor"):
 *
 * - **In memory**, up to 1 MiB: typed bytes from the manifest, or an entry (a loaded file, typed
 *   bytes past 4 KiB) read once from the engine. Each edit is committed to the source: at once up
 *   to 4 KiB, else 300 ms after the last one (the document's own delay), as hex the engine takes
 *   (`{ hex }`; past 4 KiB the document puts it in an entry).
 * - **In windows**, past 1 MiB (a loaded file, up to 16 MiB): the editor draws the engine's 64 KB
 *   windows of the node's value, as the hex view does, and edits are a patch over them
 *   (PatchedBytes). The patch is committed 300 ms after the last edit by writing the value into
 *   a file of the origin's private file system (the web, VS Code) that becomes the source's new
 *   entry, as *Load file…* does. The desktop host gives the page no such file, and its engine has
 *   no patched input: there a value this large is read-only (see the task's report).
 *
 * The editor never holds the value as text: hex is made only for the engine's `{ hex }` of a value
 * held in memory.
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { hasDesktopHost } from '@shared/bitsmixer/client/desktop';
import { INLINE_MAX_BYTES, type SourceDoc } from '@shared/format/bitsmixer/manifest';
import { isVSCode } from '@utils/system';
import { documents } from '../document/document';
import * as web from '../document/web-storage';
import { runtime } from '../engine/runtime';
import { useHexWindows } from '../hex/use-hex-windows';
import { ROW_BYTES, WINDOW_BYTES } from '../hex/hex-windows';
import { useSheetStore } from '../store/sheet-store';
import { useSourceStore } from '../store/source-store';
import {
  bytesToHex,
  inlineBytes,
  inlineRef,
  loadedFrom,
  withLook,
  type InputLook,
} from './input-value';
import { PatchedBytes } from './patched-bytes';

/** Values up to this are edited in memory; larger ones in windows */
export const MEMORY_EDIT_MAX = 1024 * 1024;
/** Commits of values past INLINE_MAX_BYTES wait this long after the last edit */
export const COMMIT_DELAY_MS = 300;

export type InputBytesState =
  /** The bytes are here (all, or the windows as they come) */
  | 'ready'
  /** An entry being read into memory */
  | 'loading'
  /** The source has no data (missing, an error): its status says why */
  | 'none';

export interface InputBytes {
  state: InputBytesState;
  bytes: PatchedBytes | null;
  /** Changes with every edit and every window that arrives: the view redraws on it */
  version: number;
  /** Read in windows (a large value) */
  windowed: boolean;
  /** Editing is off here: why (an i18n key), or null */
  readOnly: string | null;
  /** A large value's edit being written: edits wait */
  committing: boolean;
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
}

interface Held {
  sourceId: string;
  loads: number;
  bytes: PatchedBytes;
  windowed: boolean;
  /** The reference this editor last wrote: a change to it from elsewhere takes the bytes again */
  own: SourceDoc | null;
}

/** A change the document makes to a reference without changing its bytes */
function sameBytes(own: SourceDoc | null, next: SourceDoc, size: number | null, held: number) {
  if (!own) return false;
  const o = own as { mode?: string; entry?: string; kind?: string };
  const n = next as { mode?: string; entry?: string; kind?: string };
  if (o.kind !== 'data' || n.kind !== 'data') return false;
  // Typed bytes past 4 KiB moved into an entry; an entry given its hash once written
  if (o.mode === 'inline' && n.mode === 'embedded') return size === held;
  if (o.mode === 'embedded' && n.mode === 'embedded') return o.entry === n.entry;
  return false;
}

export function useInputBytes(nodeId: string, sourceId: string, look: InputLook): InputBytes {
  const src = useSourceStore(s => s.sources[sourceId]);
  const loads = useSheetStore(s => s.loads);
  const [version, bump] = useReducer((v: number) => v + 1, 0);
  const held = useRef<Held | null>(null);
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lookRef = useRef(look);
  lookRef.current = look;

  const ready = src?.state === 'ready' && src.value !== null;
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
  const keep =
    h !== null &&
    h.sourceId === sourceId &&
    h.loads === loads &&
    ready &&
    ref !== undefined &&
    h.windowed === windowed &&
    (ref === h.own || sameBytes(h.own, ref, src?.size ?? null, h.bytes.length));
  if (h && keep && ref !== h.own) h.own = ref ?? null;
  if (!keep) {
    held.current = null;
    if (ready && ref && inline) {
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
      held.current = {
        sourceId,
        loads,
        bytes: new PatchedBytes(size, i => {
          const w = windowsRef.current.window(Math.floor(i / WINDOW_BYTES));
          const k = i % WINDOW_BYTES;
          return w && k < w.byteLength ? w[k] : undefined;
        }),
        windowed: true,
        own: ref,
      };
    }
  }

  // An entry up to 1 MiB: read whole, once, into memory
  const needsLoad = ready && !inline && !windowed && held.current === null;
  useEffect(() => {
    if (!needsLoad || !ref) return;
    let cancelled = false;
    setLoading(true);
    const want = ref;
    void (async () => {
      for (let attempt = 0; attempt < 40 && !cancelled; attempt++) {
        try {
          const client = await runtime.ensureClient();
          const w = await client.request(nodeId, undefined, 0, Math.max(1, size), {
            priority: 10,
          }).result;
          if (cancelled) return;
          if (useSourceStore.getState().sources[sourceId]?.ref !== want) return;
          held.current = {
            sourceId,
            loads: useSheetStore.getState().loads,
            bytes: PatchedBytes.of(w.bytes.slice(0, size)),
            windowed: false,
            own: want,
          };
          setLoading(false);
          bump();
          return;
        } catch {
          // The engine hasn't the node's new value yet (stale, a restart): again shortly
          await new Promise(r => setTimeout(r, 150));
        }
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [needsLoad, nodeId, sourceId, ref, size]);

  const commitMemory = useCallback(() => {
    const hh = held.current;
    if (!hh || hh.windowed) return;
    const bytes = hh.bytes.toBytes();
    if (!bytes) return;
    const store = useSourceStore.getState();
    const cur = store.sources[sourceId];
    if (!cur) return;
    const next = inlineRef(sourceId, bytes, lookRef.current, loadedFrom(cur.ref));
    documents.forget(sourceId);
    hh.own = next;
    store.put(sourceId, {
      ref: next,
      state: 'ready',
      value: { hex: bytesToHex(bytes) },
      size: bytes.length,
    });
  }, [sourceId]);

  const commitWindowed = useCallback(async () => {
    const hh = held.current;
    if (!hh || !hh.windowed || !hh.bytes.modified) return;
    setCommitting(true);
    setFailure(null);
    try {
      const client = await runtime.ensureClient();
      const name = `edit-${documents.docId}-${sourceId}-${Date.now().toString(36)}.bin`;
      const handle = isVSCode ? await web.editorHandle(name, true) : await web.scratchHandle(name);
      if (!handle) throw new Error('no file for the edit');
      const out = await (
        handle as FileSystemFileHandle & {
          createWritable(): Promise<FileSystemWritableFileStream>;
        }
      ).createWritable();
      try {
        for (const seg of hh.bytes.segments()) {
          if (seg.from === 'add') {
            await out.write(seg.bytes as Uint8Array<ArrayBuffer>);
            continue;
          }
          // The unchanged stretches come from the engine, a MiB at a time, never all at once
          for (let off = seg.start; off < seg.start + seg.length; off += MEMORY_EDIT_MAX) {
            const len = Math.min(MEMORY_EDIT_MAX, seg.start + seg.length - off);
            const w = await client.request(nodeId, undefined, off, len, { priority: 5 }).result;
            if (w.bytes.byteLength < len) throw new Error('the value ended early');
            await out.write(w.bytes.subarray(0, len) as Uint8Array<ArrayBuffer>);
          }
        }
      } finally {
        await out.close();
      }
      const opened = await client.openFile(handle);
      const store = useSourceStore.getState();
      const cur = store.sources[sourceId];
      const shown = (cur?.ref as { name?: string | null } | undefined)?.name ?? 'edited';
      const runtimeOf = documents.embedFile(sourceId, opened.file, shown, opened.size, 'data');
      // Still the loaded file's value, edited: its origin stays
      const from = loadedFrom(cur?.ref);
      const next = withLook(
        from.origin
          ? ({ ...runtimeOf.ref, origin: from.origin } as typeof runtimeOf.ref)
          : runtimeOf.ref,
        lookRef.current
      );
      // The new value is the base now: its windows are read again, with no patch over them
      held.current = null;
      store.put(sourceId, { ...runtimeOf, ref: next });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setCommitting(false);
      bump();
    }
  }, [nodeId, sourceId]);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
      if (held.current?.windowed) void commitWindowed();
      else commitMemory();
    }
  }, [commitMemory, commitWindowed]);

  const edited = useCallback(() => {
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
      if (held.current?.windowed) void commitWindowed();
      else commitMemory();
    }, COMMIT_DELAY_MS);
  }, [commitMemory, commitWindowed]);

  // Leaving (the node deleted, the tool left): what's waiting is committed
  useEffect(() => () => flush(), [flush]);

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
      if (!cur) return;
      const r = withLook(cur.ref, next);
      if (held.current) held.current.own = r;
      lookRef.current = next;
      store.patch(sourceId, { ref: r });
    },
    [flush, sourceId]
  );

  const readOnly = useMemo(() => {
    if (!windowed) return null;
    // The desktop: no private file to write the edited value into (see the header)
    return hasDesktopHost(globalThis) ? 'tools.bitsmixer.nodes.input.largeReadOnly' : null;
  }, [windowed]);

  const state: InputBytesState = !ready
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
    readOnly,
    committing,
    failure,
    edited,
    flush,
    setView,
    setLook,
  };
}

/**
 * The hex monitor's reads (UI.md, "The hex monitor"): the windows `planWindows` names, asked from
 * the engine as the view moves. The visible ones go first, pinned and at the highest priority; the
 * ones around them after; a window no longer needed is cancelled before it's answered. At most
 * 64 windows (4 MiB) are kept, never the whole value.
 *
 * A value whose size isn't known yet (a streaming prefix) grows as windows come back full; `end()`
 * asks for the size itself (the engine makes the value to its end, with its progress on the
 * nodes), and the view jumps there when it's known.
 *
 * A new value of the same source (an edit upstream) doesn't blank the view: what
 * was drawn stays as a stale layer (`shownWindow`, `shownExtent`, `shownSize`) until the new
 * value's visible windows are all here, an error, 1 s, or another source. Reads never see it:
 * `window()` gives only windows asked for the value the engine has now (hex-windows.ts,
 * `ShownWindows`).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { runtime } from '@/bitsmixer/engine/runtime';
import { sharedRequest } from '@/bitsmixer/engine/shared-reads';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { useOutputRead } from '@/bitsmixer/features/nodes/use-wired-source';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { MAX_OFFSET, planWindows, ShownWindows, WINDOW_BYTES, type HexView } from './hex-windows';

/** A visible window outranks a strip (1) and what's around it (4.4: what's on screen first) */
export const VISIBLE_PRIORITY = 10;
export const AROUND_PRIORITY = 5;
const KEEP_WINDOWS = 64;
/** The longest a stale layer is drawn, when the engine is slow to give the new windows */
export const STALE_MS = 1000;

export interface HexWindows {
  /**
   * A window's bytes, when it's here: only ever of the value the engine has now (for reads). With
   * `key`, only of the value of that key
   */
  window(index: number, key?: string): Uint8Array | undefined;
  /** What to draw: the window of the value now, else the one drawn before it (a stale layer) */
  shownWindow(index: number): Uint8Array | undefined;
  /** The extent and size to draw: the value's, or the one drawn before while it isn't known */
  shownExtent: number;
  shownSize: number | null;
  /** A stale layer is drawn */
  stale: boolean;
  /** The value's size when it's known */
  size: number | null;
  /** How far the value is known (its size, or what has been read of a prefix) */
  extent: number;
  /** The source's error, when it gave no value */
  error: BmErrorInfo | null;
  /** Asks for the value's end (its size): true while that's under way */
  findingEnd: boolean;
  end(): Promise<number | null>;
  /** Changes whenever a window arrives: the view redraws on it */
  version: number;
  /**
   * The value key of the value the windows are of: it follows the node's own a drawing later, once
   * the windows of the value before are forgotten
   */
  key: string | undefined;
  /** Changes when the windows are forgotten: a new value synced, or another node's */
  epoch: number;
}

/**
 * A range of the source's value shown as the whole value: a list's item, the Hex and
 * Text views' stepper. Its windows are the range's, offset 0 its first byte; `key` names it, so
 * another item is another value
 */
export interface WindowSlice {
  /** The source's output port: its first when absent (Query's Values is its third) */
  port?: string;
  offset: number;
  length: number;
  key: string;
}

export function useHexWindows(
  sourceNode: string | null,
  view: HexView,
  slice?: WindowSlice | null,
  /**
   * The source's output port, when it isn't its first (a Check monitor's failures,
   * Query's Count): before, a view read the node's first output whatever port was wired
   */
  port?: string,
  /** Nothing new is asked while paused: what's been read is kept for when it's shown again */
  paused = false
): HexWindows {
  const result = useEngineStore(s => (sourceNode ? s.results[sourceNode] : undefined));
  // The strip's result is the first output's: another one's bytes, size and error come by its own
  // windows, but for an error upstream, which stopped them all
  const output = slice?.port ?? port;
  const read = useOutputRead(sourceNode, output);
  const cancelled = useEngineStore(s => (sourceNode ? s.cancelled[sourceNode] === true : false));
  const store = useRef(new ShownWindows(KEEP_WINDOWS));
  const lru = useRef(store.current.fresh);
  const pending = useRef(new Map<number, BmRequest>());
  const [version, bump] = useReducer((v: number) => v + 1, 0);
  const [found, setFound] = useState<{ size: number | null; extent: number }>({
    size: null,
    extent: 0,
  });
  const [error, setError] = useState<BmErrorInfo | null>(null);
  const [findingEnd, setFindingEnd] = useState(false);
  /** Bumped to ask again: after the engine restarted, or a window went stale under an edit */
  const [retry, setRetry] = useState(0);
  /** Bumped when the value changes: what was asked is gone, so the windows are asked again */
  const [epoch, setEpoch] = useState(0);
  const endRequest = useRef<BmRequest | null>(null);

  const foundRef = useRef(found);
  foundRef.current = found;
  const lastSource = useRef<string | null>(null);
  const staleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A new value (another source, or an edit the engine has synced): forget what was read, but
  // keep what was drawn of the same source as a stale layer until the new windows replace it. A
  // strip asked again for the same value (its size) changes nothing here. A new value is a new
  // key of the source node: an edit elsewhere keeps the windows
  const valueKey = useValueKey(sourceNode, slice?.port ?? port);
  useEffect(() => {
    const same = sourceNode !== null && lastSource.current === sourceNode;
    lastSource.current = sourceNode;
    store.current.newValue(same, foundRef.current, valueKey);
    if (staleTimer.current) clearTimeout(staleTimer.current);
    staleTimer.current = null;
    if (store.current.staleLayer) {
      staleTimer.current = setTimeout(() => {
        staleTimer.current = null;
        if (store.current.dropStale()) bump();
      }, STALE_MS);
    }
    for (const r of pending.current.values()) r.cancel();
    pending.current.clear();
    endRequest.current?.cancel();
    endRequest.current = null;
    setFindingEnd(false);
    // A value changed and changed back: the strip's result is this value's already, and no new one
    // comes to say its size
    const strip = useEngineStore.getState();
    const known = sourceNode ? strip.results[sourceNode] : undefined;
    const current =
      output === undefined &&
      known?.key !== undefined &&
      known.key === (sourceNode ? strip.keys[sourceNode] : undefined);
    if (slice) setFound({ size: slice.length, extent: slice.length });
    else if (current) setFound({ size: known.size, extent: known.size ?? known.known });
    else setFound({ size: null, extent: 0 });
    setError(null);
    setEpoch(e => e + 1);
    bump();
    // slice?.key stands for the slice and its port
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceNode, valueKey, slice?.key, port]);

  // What the source's strip knows: its size, or how far its prefix goes, and its error
  const lastRead = useRef(read);
  useEffect(() => {
    // An error upstream that's gone: the output's own windows say what it gives
    if (lastRead.current === 'strip' && read !== 'strip') setError(null);
    lastRead.current = read;
    if (slice) {
      // An item: its length is its size, known at once
      setFound(f =>
        f.size === slice.length && f.extent === slice.length
          ? f
          : { size: slice.length, extent: slice.length }
      );
      if (read === 'strip') setError(result?.error ?? null);
      return;
    }
    if (read !== 'strip') return;
    if (output !== undefined) {
      setError(result?.error ?? null);
      return;
    }
    setFound(f => {
      const size = f.size ?? result?.size ?? null;
      const extent = Math.max(f.extent, result ? (result.size ?? result.known) : 0);
      return size === f.size && extent === f.extent ? f : { size, extent };
    });
    setError(result?.error ?? null);
    // slice?.key stands for the slice
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result, slice?.key, output, read]);

  const size = found.size;
  const extent = found.size ?? found.extent;
  // While the size isn't known, the window after the known prefix is asked too, so the prefix grows
  // as the view comes near its end
  const plan = useMemo(
    () =>
      planWindows(
        view,
        size ?? (extent > 0 ? extent + WINDOW_BYTES : read === 'own' ? WINDOW_BYTES : 0)
      ),
    [view, size, extent, read]
  );
  const planKey = `${plan.visible.join(',')}|${plan.around.join(',')}`;

  // The stale layer goes once the new value's visible windows are all here, or on an error
  useEffect(() => {
    const dropped = error
      ? store.current.dropStale()
      : store.current.settle(plan.visible, size !== null || extent > 0);
    if (dropped) bump();
    // planKey stands for the plan
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, planKey, size, extent, error]);

  useEffect(() => {
    if (!sourceNode || cancelled || error || paused) {
      for (const r of pending.current.values()) r.cancel();
      pending.current.clear();
      return;
    }
    const wanted = [...plan.visible, ...plan.around];
    const keep = new Set(wanted);
    for (const [i, r] of pending.current) {
      if (!keep.has(i)) {
        r.cancel();
        pending.current.delete(i);
      }
    }
    let gone = false;
    void runtime.ensureClient().then(client => {
      // Asked before the engine was there, and since then another source is shown
      if (gone) return;
      // The node's value changed since this drawing: a window asked now is the new one's
      if (windowValueKey(useEngineStore.getState().keys, sourceNode, output) !== valueKey) {
        setRetry(n => n + 1);
        return;
      }
      for (const i of wanted) {
        if (lru.current.has(i) || pending.current.has(i)) continue;
        const visible = plan.visible.includes(i);
        // An item: the window of its range
        if (slice && i * WINDOW_BYTES >= slice.length) continue;
        const r = slice
          ? sharedRequest(
              client,
              sourceNode,
              slice.port,
              slice.offset + i * WINDOW_BYTES,
              Math.min(WINDOW_BYTES, slice.length - i * WINDOW_BYTES),
              { priority: visible ? VISIBLE_PRIORITY : AROUND_PRIORITY, pin: visible }
            )
          : sharedRequest(client, sourceNode, port, i * WINDOW_BYTES, WINDOW_BYTES, {
              priority: visible ? VISIBLE_PRIORITY : AROUND_PRIORITY,
              pin: visible,
            });
        pending.current.set(i, r);
        r.result.then(
          w => {
            if (pending.current.get(i) !== r) return;
            pending.current.delete(i);
            lru.current.set(i, w.bytes, keep);
            if (slice) {
              bump();
              return;
            }
            setFound(f => {
              const s = w.size ?? f.size;
              // An empty window (past the value's end) says nothing about how far the value goes:
              // it would push the extent to its own end (a 64-byte value drawn to 0xFFFF)
              const e =
                w.bytes.byteLength > 0
                  ? Math.max(f.extent, i * WINDOW_BYTES + w.bytes.byteLength)
                  : f.extent;
              return s === f.size && e === f.extent ? f : { size: s, extent: e };
            });
            bump();
          },
          (e: unknown) => {
            if (pending.current.get(i) !== r) return;
            pending.current.delete(i);
            if (isRetryable(e)) {
              // The client replays the graph after a restart; an edit made the window stale
              setTimeout(() => setRetry(n => n + 1), e.code === 'stale' ? 20 : 100);
            } else if (e instanceof BmError && (e.code === 'op-error' || e.code === 'refused')) {
              setError({
                key: e.key ?? 'engine.errors.ioError',
                values: e.values ?? {},
                node: e.node,
              });
            }
            // cancelled: the plan no longer needs it, or the user cancelled the source
          }
        );
      }
    });
    return () => {
      gone = true;
    };
    // planKey stands for the plan; retry and epoch ask again (a restart, a stale window, a new
    // value)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceNode, planKey, cancelled, error, retry, epoch, port, paused]);

  // Cancelled upstream: stop what's pending
  useEffect(() => {
    if (cancelled) endRequest.current?.cancel();
  }, [cancelled]);

  // Unmount: nothing left pending
  useEffect(
    () => () => {
      for (const r of pending.current.values()) r.cancel();
      pending.current.clear();
      endRequest.current?.cancel();
      if (staleTimer.current) clearTimeout(staleTimer.current);
    },
    []
  );

  const end = useCallback(async (): Promise<number | null> => {
    if (!sourceNode) return null;
    if (slice) return slice.length;
    if (size !== null) return size;
    const client = await runtime.ensureClient();
    endRequest.current?.cancel();
    const r = client.request(sourceNode, port, MAX_OFFSET, 1, { priority: VISIBLE_PRIORITY });
    endRequest.current = r;
    setFindingEnd(true);
    try {
      const w = await r.result;
      let end = w.size;
      if (end === null) {
        // A seekable op computes a far window alone, and such a window has no size: the value is
        // made now, so a window at its start says it
        const head = await client.request(sourceNode, port, 0, 1, {
          priority: VISIBLE_PRIORITY,
        }).result;
        end = head.size;
      }
      if (end !== null) {
        const known = end;
        setFound(f => ({ size: known, extent: Math.max(f.extent, known) }));
      }
      return end;
    } catch {
      return null;
    } finally {
      if (endRequest.current === r) {
        endRequest.current = null;
        setFindingEnd(false);
      }
    }
    // slice?.length stands for the slice
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceNode, size, slice?.length, port]);

  const window = useCallback(
    (index: number, key?: string) =>
      key === undefined || key === store.current.key ? store.current.window(index) : undefined,
    []
  );
  const shownWindow = useCallback((index: number) => store.current.shown(index), []);
  const staleLayer = store.current.staleLayer;
  const shownSize = size ?? staleLayer?.size ?? null;
  const shownExtent = staleLayer ? (size ?? Math.max(extent, staleLayer.extent)) : extent;

  return {
    window,
    shownWindow,
    shownExtent,
    shownSize,
    stale: staleLayer !== null,
    size,
    extent,
    error,
    findingEnd,
    end,
    version,
    key: store.current.key,
    epoch,
  };
}

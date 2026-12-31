/**
 * What's wired into a node's input or parameter port, and its result: through
 * `wiredSource`, so a wire from a Tree monitor's pin reads the pin's hidden op, not the monitor.
 *
 * An op can fail one output and give the others, so what an output gave, its value or its error, is
 * the output's own (`useOutputState`). The strip's result (`results[resultId]`) is the node's first
 * output's; any other output is read by its own window, asked again when the node's value key
 * changes.
 */
import { useEffect, useMemo, useState } from 'react';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { HEAD_BYTES, STRIP_WINDOW } from '@/bitsmixer/engine/strip-sizes';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useViewClient, useViewShows } from '@/bitsmixer/features/secrets/view-shows';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import { shownErrorNode } from '@/bitsmixer/engine/scoped-client';
import { engineScope } from '@/bitsmixer/stores/open-chain';
import type { FormatDetection } from '@shared/format/detection/types';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useIsLate, useIsOld } from './use-is-late';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import {
  isNamedChainOutput,
  wiredSource,
  type WiredSource,
} from '@shared/tools/bitsmixer/edit/wires';
import type { StripResult } from '@/bitsmixer/stores/engine-store';

/** A wired output's first bytes and its size (null while it's a prefix so far) */
export interface WiredValue {
  head: Uint8Array;
  size: number | null;
  known: number;
  formats?: FormatDetection;
  /** The value key it was read under */
  key?: string;
}

/** An output's first bytes, by its own window: for an output that isn't the node's first */
type PortHeadResult = { value: WiredValue; error?: never } | { error: BmErrorInfo; value?: never };

/** Whether what a node shows is of older inputs for so long that it's shown as old */
export const useIsAged = (node: string | null): boolean =>
  useEngineStore(s => node !== null && s.aged[node] === true);

/**
 * Whether a node's other outputs are asked for their own values: it ran, and what failed, if
 * anything, is here, as an op can fail one output (the first too) and give the others
 */
export function ownOutputsAsked(nodeId: string, result: StripResult | undefined): boolean {
  if (!result) return false;
  const error = result.error;
  if (error && errorKind(error.key) === 'covered') return true;
  return error ? !error.node || error.node === nodeId : result.state !== 'error';
}

/** `port` undefined: the node's first; null: nothing is asked */
export function usePortHeadResult(
  node: string | null,
  port: string | null | undefined,
  format = false
): (PortHeadResult & { isOld: boolean }) | null {
  const ensureClient = useViewClient();
  const valueKey = useValueKey(node, port);
  const complete = useEngineStore(s => {
    const state = (format || port === undefined) && node ? s.status[node]?.state : undefined;
    return state === 'done' || state === 'cut';
  });
  const cancelled = useEngineStore(s => (node ? s.cancelled[node] === true : false));
  const [read, setRead] = useState<{ of: string | undefined; result: PortHeadResult } | null>(null);
  /** Bumped to ask again: the engine restarted, or an edit made the read stale */
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!node || port === null) {
      setRead(null);
      return;
    }
    // A cancelled node is asked for nothing until Run; what was read of it stays shown
    if (cancelled) return;
    let gone = false;
    let request: BmRequest | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void ensureClient().then(async client => {
      if (gone) return;
      try {
        request = client.request(node, port, 0, format ? STRIP_WINDOW : HEAD_BYTES, {
          priority: 2,
          runCovered: true,
          ...(format ? { format: true } : {}),
        });
        const w = await request.result;
        if (!gone) {
          const value = {
            head: w.bytes.slice(0, HEAD_BYTES),
            size: w.size,
            known: w.bytes.byteLength,
            ...(w.formats ? { formats: w.formats } : {}),
            ...(valueKey !== undefined ? { key: valueKey } : {}),
          };
          setRead({ of: valueKey, result: { value } });
        }
      } catch (error) {
        if (gone) return;
        if (isRetryable(error)) {
          timer = setTimeout(() => setRetry(n => n + 1), error.code === 'stale' ? 20 : 100);
          return;
        }
        const own =
          error instanceof BmError && (error.code === 'op-error' || error.code === 'refused');
        if (!own) return setRead(null);
        const said = {
          key: error.key ?? 'engine.errors.ioError',
          values: error.values ?? {},
          node: shownErrorNode(engineScope().prefix, error.node),
        };
        setRead({ of: valueKey, result: { error: said } });
      }
    });
    return () => {
      gone = true;
      clearTimeout(timer);
      // Left asking, it would keep the cancelled node's run needed, and the run's end would take
      // the cancellation back
      if (useEngineStore.getState().cancelled[node]) request?.cancel();
    };
  }, [node, port, valueKey, format, complete, cancelled, retry, ensureClient]);
  // What the last value gave stays for a moment, and goes with the node's first output's, not just after it
  const isCurrent = valueKey === undefined || read?.of === valueKey;
  const isNodeLate = useEngineStore(s => !!node && s.late[node] === true);
  const late = useIsLate(isCurrent) || (isNodeLate && !isCurrent);
  const isNodeAged = useIsAged(node);
  const isOld = useIsOld(isCurrent) || (isNodeAged && !isCurrent);
  const stop = useStop(node, port ?? undefined);
  const stopped = useMemo(() => stop && { error: stop, isOld: false }, [stop]);
  const result = late || !node || port === null ? undefined : read?.result;
  const shown = useMemo(() => (result ? { ...result, isOld } : null), [result, isOld]);
  return stopped && read?.of !== valueKey ? stopped : shown;
}

/** Why a node's output has no value while something ends each engine (`runtime.stopOf`) */
export function useStop(node: string | null, port?: string, isAll = false): BmErrorInfo | null {
  const said = useEngineStore(s => {
    const stop = node && s.problem?.kind === 'failing' ? runtime.stopOf(node, port, isAll) : null;
    return stop && JSON.stringify(stop);
  });
  return useMemo(() => {
    const stop: BmErrorInfo | null = said ? JSON.parse(said) : null;
    return stop;
  }, [said]);
}

/** What the node's first output gave, for a strip or a view */
export const useFirstResult = (node: string | null): StripResult | undefined =>
  useEngineStore(s => (node ? s.results[node] : undefined));

/** Whether a view shows the value that the strip has covered */
function useAsksItself(strip: StripResult | undefined): boolean {
  const shows = useViewShows() !== null;
  return shows && !!strip?.error && errorKind(strip.error.key) === 'covered';
}

/**
 * The same for a view that shows a covered value: its strip stays covered, so the view asks for
 * itself (`useViewClient`)
 */
export function useViewResult(node: string | null): StripResult | undefined {
  const strip = useFirstResult(node);
  const asks = useAsksItself(strip);
  const own = usePortHeadResult(asks ? node : null, asks ? undefined : null);
  return useMemo(() => {
    if (!asks) return strip;
    if (!own) return undefined;
    if (own.value) return { ...own.value, state: own.value.size === null ? 'running' : 'done' };
    return { head: new Uint8Array(0), size: null, known: 0, state: 'error', error: own.error };
  }, [asks, strip, own]);
}

export function usePortHead(
  node: string | null,
  port: string | null,
  format = false
): WiredValue | null {
  return usePortHeadResult(node, port, format)?.value ?? null;
}

/** Where what an output gave is read: `waits` while nothing says yet that it can be asked for */
type OutputRead = 'strip' | 'own' | 'waits';

/**
 * Whether the strip's result (`results[node]`) speaks for an output: it does for the first one
 * (`port` undefined), and for all of them when an error upstream stopped the node. Else the output
 * is asked for by its own window, as an op can fail one and give the others, and each output of a
 * chain (`chainOutput`: another than its first, `isNamedChainOutput`) can have a source of its own
 */
export function outputRead(
  chainOutput: boolean,
  engine: Pick<ReturnType<typeof useEngineStore.getState>, 'keys' | 'results'>,
  node: string,
  port: string | undefined
): OutputRead {
  if (port === undefined) return 'strip';
  if (chainOutput) {
    return windowValueKey(engine.keys, node) === undefined ? 'waits' : 'own';
  }
  const result = engine.results[node];
  if (!result) return 'waits';
  return ownOutputsAsked(node, result) ? 'own' : 'strip';
}

export function useOutputRead(node: string | null, port: string | undefined): OutputRead {
  const chainOutput = useSheetStore(s => isNamedChainOutput(s, node, port));
  return useEngineStore(s => (node ? outputRead(chainOutput, s, node, port) : 'waits'));
}

/** What one output gave: its value, or its own error */
export interface OutputState {
  error?: BmErrorInfo;
  value: WiredValue | null;
  /** It's of older inputs, and shown so */
  isOld?: boolean;
}

/** What one output of a node gave (`port` undefined: its first); null while it isn't known */
export function useOutputState(node: string | null, port: string | undefined): OutputState | null {
  const result = useFirstResult(node);
  const asks = useAsksItself(result);
  const read = useOutputRead(node, port);
  // One reader for both: every wired input of every node is here, and each hook of it counts
  const isOwn = read === 'own' || asks;
  const own = usePortHeadResult(
    isOwn ? node : null,
    read === 'own' ? (port ?? null) : asks ? undefined : null
  );
  const isAged = useIsAged(node);
  return useMemo(() => {
    if (isOwn) return own && { error: own.error, value: own.value ?? null, isOld: own.isOld };
    if (read === 'waits' || !result) return null;
    if (result.error) return { error: result.error, value: null, isOld: isAged };
    return port === undefined ? { value: result, isOld: isAged } : null;
  }, [isOwn, read, own, result, port, isAged]);
}

export function useWiredSource(
  nodeId: string,
  port: string
): { source: WiredSource | null; result: OutputState | null; value: WiredValue | null } {
  // A string key, so the selector is stable while the wire is the same
  const key = useSheetStore(s => {
    const w = wiredSource(s, { node: nodeId, port });
    return w ? JSON.stringify(w) : '';
  });
  const source = useMemo<WiredSource | null>(
    () => (key ? (JSON.parse(key) as WiredSource) : null),
    [key]
  );
  const result = useOutputState(
    source?.resultId ?? null,
    source && !source.first ? source.port : undefined
  );
  return { source, result, value: result?.value ?? null };
}

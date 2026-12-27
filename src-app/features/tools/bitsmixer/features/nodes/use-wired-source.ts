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
import { shownErrorNode } from '@/bitsmixer/engine/scoped-client';
import { engineScope } from '@/bitsmixer/stores/open-chain';
import type { FormatDetection } from '@shared/format/detection/types';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useIsLate } from './use-is-late';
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
}

/** An output's first bytes, by its own window: for an output that isn't the node's first */
type PortHeadResult = { value: WiredValue; error?: never } | { error: BmErrorInfo; value?: never };

/**
 * Whether a node's other outputs are asked for their own values: it ran, and what failed, if
 * anything, is here, as an op can fail one output (the first too) and give the others
 */
export function ownOutputsAsked(nodeId: string, result: StripResult | undefined): boolean {
  if (!result) return false;
  const error = result.error;
  return error ? !error.node || error.node === nodeId : result.state !== 'error';
}

export function usePortHeadResult(
  node: string | null,
  port: string | null,
  format = false
): PortHeadResult | null {
  const valueKey = useValueKey(node, port);
  const complete = useEngineStore(s => {
    const state = format && node ? s.status[node]?.state : undefined;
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
    void runtime.ensureClient().then(async client => {
      if (gone) return;
      try {
        request = client.request(node, port, 0, format ? STRIP_WINDOW : HEAD_BYTES, {
          priority: 2,
          ...(format ? { format: true } : {}),
        });
        const w = await request.result;
        if (!gone) {
          const value = {
            head: w.bytes.slice(0, HEAD_BYTES),
            size: w.size,
            known: w.bytes.byteLength,
            ...(w.formats ? { formats: w.formats } : {}),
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
  }, [node, port, valueKey, format, complete, cancelled, retry]);
  // The last value stays until the next comes. Its error doesn't: the node's first output shows the
  // next value from its first bytes on, and the error would stand beside it for all of the run
  const late = useIsLate(valueKey, read?.of === valueKey);
  const stop = useStop(node, port ?? undefined);
  const stopped = useMemo(() => stop && { error: stop }, [stop]);
  if (stopped && read?.of !== valueKey) return stopped;
  return read?.result.error && late ? null : (read?.result ?? null);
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

/**
 * What the node's first output gave, for a strip or a view: an error of the value before goes as
 * another output's does, at the same moment
 */
export function useFirstResult(node: string | null): StripResult | undefined {
  const result = useEngineStore(s => (node ? s.results[node] : undefined));
  const valueKey = useValueKey(node);
  const late = useIsLate(valueKey, result?.key === undefined || result.key === valueKey);
  return result?.error && late ? undefined : result;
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
}

/** What one output of a node gave (`port` undefined: its first); null while it isn't known */
export function useOutputState(node: string | null, port: string | undefined): OutputState | null {
  const result = useFirstResult(node);
  const read = useOutputRead(node, port);
  const own = usePortHeadResult(
    read === 'own' ? node : null,
    read === 'own' ? (port ?? null) : null
  );
  return useMemo(() => {
    if (read === 'own')
      return own && (own.error ? { error: own.error, value: null } : { value: own.value });
    if (read === 'waits' || !result) return null;
    if (result.error) return { error: result.error, value: null };
    return port === undefined ? { value: result } : null;
  }, [read, own, result, port]);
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

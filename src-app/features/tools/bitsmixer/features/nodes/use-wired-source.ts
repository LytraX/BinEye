/**
 * What's wired into a node's input or parameter port, and its result: through
 * `wiredSource`, so a wire from a Tree monitor's pin reads the pin's hidden op, not the monitor.
 *
 * `value` is the wired output's own first bytes and size. The strip's result
 * (`results[resultId]`) is the node's first output, so a wire from another output (Query's Values,
 * its Count) is read by its own window, asked again when the node's value key changes. Before,
 * such a wire showed the first output's size (Query's record: "13.1 KiB" for 12 numbers).
 */
import { useEffect, useMemo, useState } from 'react';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { HEAD_BYTES, STRIP_WINDOW } from '@/bitsmixer/engine/strip-sizes';
import { runtime } from '@/bitsmixer/engine/runtime';
import { shownErrorNode } from '@/bitsmixer/engine/scoped-client';
import { engineScope } from '@/bitsmixer/stores/open-chain';
import type { FormatDetection } from '@shared/format/detection/types';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { wiredSource, type WiredSource } from '@shared/tools/bitsmixer/edit/wires';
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
  const [value, setValue] = useState<PortHeadResult | null>(null);
  /** Bumped to ask again: the engine restarted, or an edit made the read stale */
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!node || port === null) {
      setValue(null);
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
          setValue({
            value: {
              head: w.bytes.slice(0, HEAD_BYTES),
              size: w.size,
              known: w.bytes.byteLength,
              ...(w.formats ? { formats: w.formats } : {}),
            },
          });
        }
      } catch (error) {
        if (gone) return;
        if (isRetryable(error)) {
          timer = setTimeout(() => setRetry(n => n + 1), error.code === 'stale' ? 20 : 100);
          return;
        }
        setValue(
          error instanceof BmError && (error.code === 'op-error' || error.code === 'refused')
            ? {
                error: {
                  key: error.key ?? 'engine.errors.ioError',
                  values: error.values ?? {},
                  node: shownErrorNode(engineScope().prefix, error.node),
                },
              }
            : null
        );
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
  return value;
}

export function usePortHead(
  node: string | null,
  port: string | null,
  format = false
): WiredValue | null {
  return usePortHeadResult(node, port, format)?.value ?? null;
}

export function useWiredSource(
  nodeId: string,
  port: string
): { source: WiredSource | null; result: StripResult | undefined; value: WiredValue | null } {
  // A string key, so the selector is stable while the wire is the same
  const key = useSheetStore(s => {
    const w = wiredSource(s, { node: nodeId, port });
    return w ? JSON.stringify(w) : '';
  });
  const source = useMemo<WiredSource | null>(
    () => (key ? (JSON.parse(key) as WiredSource) : null),
    [key]
  );
  const result = useEngineStore(s => (source ? s.results[source.resultId] : undefined));
  const ok = !!result && !result.error;
  const other = usePortHead(
    source && !source.first && ok ? source.resultId : null,
    source && !source.first ? source.port : null
  );
  const value = !source || !ok ? null : source.first ? result : other;
  return { source, result, value };
}

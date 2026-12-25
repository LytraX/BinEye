/**
 * A node's states, read from the stores and, for an op's internal outputs, from the engine: what the
 * status icon and its popover show (status-model.ts puts them in order).
 */
import { useEffect, useMemo, useState } from 'react';
import { isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { engineHost, webMultiThreaded } from '@/bitsmixer/engine/engine-client';
import { runtime } from '@/bitsmixer/engine/runtime';
import { inRun, useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { readNumber } from '@shared/tools/bitsmixer/number-value';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { waitedInput } from '@/bitsmixer/stores/ports';
import { useCheckResults } from '@/bitsmixer/stores/check-results';
import { passingPair } from '@shared/tools/bitsmixer/edit/bypass';
import { repeating } from '@shared/tools/bitsmixer/edit/repeat';
import { useLineage } from '@/bitsmixer/stores/library-store';
import { statusStates, type ParamDraft } from './status-model';
import { RUNNING_DELAY_MS, useRunClock } from './use-run-clock';

/**
 * An op with an internal `truncated` output (Strings, past Most matches): whether it's
 * true for the value shown, and the op's Count then, read again when the value changes
 */
function useTruncated(
  nodeId: string,
  spec: OpSpec | undefined,
  result: StripResult | undefined
): { count: number } | null {
  const has = !!spec?.outputs.some(o => o.id === 'truncated' && o.internal && o.type === 'bool');
  const done = has && !!result && result.size !== null && !result.error;
  const key = done ? (result?.key ?? '') : null;
  const [value, setValue] = useState<{ count: number } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setValue(null);
    if (key === null) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const t = await client.request(nodeId, 'truncated', 0, 8, { priority: 8 }).result;
        if (gone || t.bytes[0] !== 1) return;
        const c = await client.request(nodeId, 'count', 0, 64, { priority: 8 }).result;
        const n = readNumber(c.bytes);
        if (!gone) setValue({ count: n?.kind === 'integer' ? Number(n.value) : 0 });
      } catch (error) {
        if (!gone && isRetryable(error)) {
          setTimeout(() => setRetry(n => n + 1), error.code === 'stale' ? 20 : 100);
        }
        // No value: no note
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, key, retry]);
  return value;
}

/**
 * An op with an internal `weakKey` number output (DES encrypt and decrypt): why its key
 * is weak (1 weak, 2 semi-weak, 3 a 3DES key whose parts cancel), 0 for none, read again when the
 * value changes. A note: the standard accepts these keys, and so does the op
 */
function useWeakKey(
  nodeId: string,
  spec: OpSpec | undefined,
  result: StripResult | undefined
): number | null {
  const has = !!spec?.outputs.some(o => o.id === 'weakKey' && o.internal && o.type === 'number');
  const done = has && !!result && result.size !== null && !result.error;
  const key = done ? (result?.key ?? '') : null;
  const [value, setValue] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setValue(null);
    if (key === null) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const w = await client.request(nodeId, 'weakKey', 0, 64, { priority: 8 }).result;
        const n = readNumber(w.bytes);
        if (!gone && n?.kind === 'integer' && Number(n.value) > 0) setValue(Number(n.value));
      } catch (error) {
        if (!gone && isRetryable(error)) {
          setTimeout(() => setRetry(n => n + 1), error.code === 'stale' ? 20 : 100);
        }
        // No value: no note
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, key, retry]);
  return value;
}

export function useNodeStates(nodeId: string, spec: OpSpec | undefined) {
  const status = useEngineStore(s => s.status[nodeId]);
  const result = useEngineStore(s => s.results[nodeId]);
  const since = useEngineStore(s => s.runningSince[nodeId]);
  const spilledBytes = useEngineStore(s => s.spilledBytes);
  const hideSpeedNotes = useSheetStore(s => s.hideSpeedNotes);
  const missing = useSheetStore(s => waitedInput(s, nodeId));
  const chain = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return n?.kind === 'chain' || (n?.kind === 'opaque' && n.raw.type === 'chain') ? n : null;
  });
  const bypassed = useSheetStore(s => passingPair(s.nodes.find(n => n.id === nodeId)) !== null);
  const repeats = useSheetStore(s => repeating(s.nodes.find(n => n.id === nodeId)));
  // A readable instance against its source: the library, or this BinEye
  const lineage = useLineage(chain?.kind === 'chain' ? chain.definition : undefined);
  const mark = useMemo(
    () => (lineage ? { case: lineage.case, origin: lineage.origin } : null),
    [lineage]
  );
  const drafts = useParamDraftsOf(nodeId, spec);
  // A Check monitor's checks that didn't pass
  const isCheck = useSheetStore(s => s.nodes.find(n => n.id === nodeId)?.kind === 'monitor.check');
  const failingChecks = useCheckResults(s => (isCheck ? s.failing[nodeId] : undefined));
  // An op that stopped at its own most (Strings)
  const truncated = useTruncated(nodeId, spec, result);
  // A DES key that's weak
  const weakKey = useWeakKey(nodeId, spec, result);
  const now = useRunClock(since);
  // A fused run's nodes take turns at "running": the node stays in its run between its turns
  const running = since !== undefined && inRun(useEngineStore.getState(), nodeId, now);
  const shownStatus = useMemo(
    () =>
      running && status && status.state !== 'running'
        ? { ...status, state: 'running' as const }
        : status,
    [running, status]
  );
  const states = useMemo(
    () =>
      statusStates({
        nodeId,
        isChain: !!chain,
        chainNotice: chain?.chainNotice,
        lineage: mark,
        status: shownStatus,
        result,
        spec,
        host: engineHost(),
        multiThreaded: webMultiThreaded(),
        spilledBytes,
        hideSpeedNotes,
        missingInput: missing,
        drafts,
        bypassed,
        repeats,
        failingChecks,
        truncated,
        weakKey,
      }),
    [
      nodeId,
      chain,
      mark,
      shownStatus,
      result,
      spec,
      spilledBytes,
      hideSpeedNotes,
      missing,
      drafts,
      bypassed,
      repeats,
      failingChecks,
      truncated,
      weakKey,
    ]
  );
  const runningShown = since !== undefined && now - since >= RUNNING_DELAY_MS;
  const shown = runningShown ? states : states.filter(s => s.kind !== 'running');
  return { states: shown, elapsed: since === undefined ? 0 : now - since };
}

/**
 * The node's parameters whose field holds a refused text (param-drafts.ts), each with the value
 * the engine still has: the stored one, or the spec's default when a sheet has none
 */
function useParamDraftsOf(nodeId: string, spec: OpSpec | undefined): ParamDraft[] | undefined {
  const forNode = useParamDrafts(s => s.drafts[nodeId]);
  const params = useSheetStore(s => {
    const n = s.nodes.find(x => x.id === nodeId);
    return n?.kind === 'op' ? n.params : undefined;
  });
  return useMemo(() => {
    if (!forNode || !spec) return undefined;
    return Object.entries(forNode).map(([param, problem]) => {
      const stored = params?.[param];
      const fallback = spec.params.find(p => p.id === param)?.default;
      return {
        param,
        problem,
        kept: typeof stored === 'string' ? stored : typeof fallback === 'string' ? fallback : '',
      };
    });
  }, [forNode, params, spec]);
}

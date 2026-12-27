/**
 * A node's states, read from the stores and, for an op's internal outputs, from the engine: what the
 * status icon and its popover show (status-model.ts puts them in order).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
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
import { useHasDamagedValue } from '@/bitsmixer/stores/damaged-values';
import { passingPair } from '@shared/tools/bitsmixer/edit/bypass';
import { repeating } from '@shared/tools/bitsmixer/edit/repeat';
import { useLineage } from '@/bitsmixer/stores/library-store';
import { statusStates, type ParamDraft } from './status-model';
import { RUNNING_DELAY_MS, useRunClock } from './use-run-clock';

/**
 * What an op's internal output says of the value shown, or null: read once the value is whole, and
 * again when it changes. Asked only while the strip shows the value the node has now: until a new
 * value's strip has come, an answer would be the new value's
 */
function useValueNote<T>(
  nodeId: string,
  has: boolean,
  result: StripResult | undefined,
  read: (client: BmClient) => Promise<T | null>
): T | null {
  const done = has && !!result && result.size !== null && !result.error;
  const key = done ? (result.key ?? '') : null;
  const latest = useEngineStore(s => key !== null && (s.keys[nodeId] ?? '') === key);
  const [note, setNote] = useState<{ key: string; value: T | null } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (key === null || !latest) return;
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const value = await read(client);
        if (!gone) setNote({ key, value });
      } catch (error) {
        if (gone) return;
        if (isRetryable(error)) {
          setTimeout(() => setRetry(n => n + 1), error.code === 'stale' ? 20 : 100);
        }
        // No value: no note
        else setNote(null);
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, key, latest, read, retry]);
  return key !== null && note?.key === key ? note.value : null;
}

const hasInternal = (spec: OpSpec | undefined, id: string, type: string) =>
  !!spec?.outputs.some(o => o.id === id && o.internal && o.type === type);

/**
 * An op with an internal `truncated` output (Strings, past Most matches): whether it's
 * true for the value shown, and the op's Count then
 */
function useTruncated(
  nodeId: string,
  spec: OpSpec | undefined,
  result: StripResult | undefined
): { count: number } | null {
  const read = useCallback(
    async (client: BmClient) => {
      const t = await client.request(nodeId, 'truncated', 0, 8, { priority: 8 }).result;
      if (t.bytes[0] !== 1) return null;
      const c = await client.request(nodeId, 'count', 0, 64, { priority: 8 }).result;
      const n = readNumber(c.bytes);
      return { count: n?.kind === 'integer' ? Number(n.value) : 0 };
    },
    [nodeId]
  );
  return useValueNote(nodeId, hasInternal(spec, 'truncated', 'bool'), result, read);
}

/**
 * An op with an internal `weakKey` number output (DES encrypt and decrypt): why its key
 * is weak (1 weak, 2 semi-weak, 3 a 3DES key whose parts cancel), null for none. A note: the
 * standard accepts these keys, and so does the op
 */
function useWeakKey(
  nodeId: string,
  spec: OpSpec | undefined,
  result: StripResult | undefined
): number | null {
  const read = useCallback(
    async (client: BmClient) => {
      const w = await client.request(nodeId, 'weakKey', 0, 64, { priority: 8 }).result;
      const n = readNumber(w.bytes);
      return n?.kind === 'integer' && Number(n.value) > 0 ? Number(n.value) : null;
    },
    [nodeId]
  );
  return useValueNote(nodeId, hasInternal(spec, 'weakKey', 'number'), result, read);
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
  const keeper = useSheetStore(s => s.nodes.find(n => n.id === nodeId));
  const isDamaged = useHasDamagedValue(keeper);
  const damaged = isDamaged ? (keeper?.kind === 'monitor.report' ? 'picture' : 'value') : null;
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
        damaged,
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
      damaged,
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

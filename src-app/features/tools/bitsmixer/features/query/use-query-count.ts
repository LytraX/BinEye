/**
 * A Query node's count (UI.md, "The Query node"): its `count` port (a number value),
 * asked after every sync, so it follows the expression as it's typed. A newer sync cancels the
 * older request; the engine cancels the older run itself, as the expression's change takes its
 * key out of the graph (ENGINE.md, "Generations, cancel, states and progress").
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { numberText } from '@/bitsmixer/features/tree/pin-model';

export const QUERY_OP = 'record.path.query';

export type QueryCount =
  | { state: 'idle' }
  | { state: 'running'; last: number | null }
  | { state: 'value'; count: number }
  | { state: 'error'; error: BmErrorInfo };

/** A count's number value (4 bytes of head, then the integer) as a number */
export function countOf(bytes: Uint8Array): number | null {
  const text = numberText(bytes);
  if (text === null) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/**
 * The count of a Query node; `active` false while it has no input (nothing is asked). Asked again
 * when the node's value key changes: an edit elsewhere keeps the count shown
 */
export function useQueryCount(nodeId: string, active: boolean): QueryCount {
  const valueKey = useValueKey(nodeId);
  const [count, setCount] = useState<QueryCount>({ state: 'idle' });
  /** Bumped to ask again after the engine restarted (no sync comes for an unchanged key) */
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!active) {
      setCount({ state: 'idle' });
      return;
    }
    setCount(c => ({
      state: 'running',
      last: c.state === 'value' ? c.count : c.state === 'running' ? c.last : null,
    }));
    let gone = false;
    let cancel: (() => void) | null = null;
    void runtime.ensureClient().then(client => {
      if (gone) return;
      const r = client.request(nodeId, 'count', 0, 16, { priority: 11 });
      cancel = () => r.cancel();
      r.result.then(
        w => {
          if (gone) return;
          const n = countOf(w.bytes);
          if (n !== null) setCount({ state: 'value', count: n });
        },
        (e: unknown) => {
          if (gone || !(e instanceof BmError)) return;
          if (e.code === 'engine-gone') {
            setTimeout(() => {
              if (!gone) setRetry(n => n + 1);
            }, 100);
            return;
          }
          // Stale or cancelled: the sync of the Query's new key asks again
          if (e.code !== 'op-error' && e.code !== 'refused') return;
          setCount({
            state: 'error',
            error: { key: e.key ?? 'engine.errors.ioError', values: e.values ?? {}, node: e.node },
          });
        }
      );
    });
    return () => {
      gone = true;
      cancel?.();
    };
  }, [nodeId, active, valueKey, retry]);

  return count;
}

/** A hidden query op: its id (a place in a list that can shift) and the expression it runs */
export interface QueryProbe {
  id: string;
  expression: string;
}

/**
 * The counts of several Query ops (a row menu's hidden queries), asked after every sync while
 * `active`. A count is the probe's id and expression together: when the list shifts and an id
 * runs another expression, the count of the one before isn't shown for it
 */
export function useQueryCounts(probes: readonly QueryProbe[], active: boolean): QueryCount[] {
  const synced = useEngineStore(s => s.synced);
  const key = JSON.stringify(probes.map(p => [p.id, p.expression]));
  const [counts, setCounts] = useState<Record<string, QueryCount>>({});

  useEffect(() => {
    const list = JSON.parse(key) as [string, string][];
    if (!active || !list.length) {
      setCounts({});
      return;
    }
    let gone = false;
    const cancels: (() => void)[] = [];
    void runtime.ensureClient().then(client => {
      if (gone) return;
      for (const [id, expression] of list) {
        const at = countKey(id, expression);
        const r = client.request(id, 'count', 0, 16, { priority: 11 });
        cancels.push(() => r.cancel());
        r.result.then(
          w => {
            const n = countOf(w.bytes);
            if (!gone && n !== null) setCounts(c => ({ ...c, [at]: { state: 'value', count: n } }));
          },
          (e: unknown) => {
            if (gone || !(e instanceof BmError)) return;
            if (e.code !== 'op-error' && e.code !== 'refused') return;
            // Asked before the sync that adds it: the sync asks again
            if (e.key === 'engine.errors.graphUnknownNode') return;
            const error = { key: e.key ?? 'engine.errors.ioError', values: e.values ?? {} };
            setCounts(c => ({ ...c, [at]: { state: 'error', error } }));
          }
        );
      }
    });
    return () => {
      gone = true;
      for (const c of cancels) c();
    };
  }, [key, active, synced]);

  return probes.map(p => counts[countKey(p.id, p.expression)] ?? { state: 'running', last: null });
}

function countKey(id: string, expression: string): string {
  return JSON.stringify([id, expression]);
}

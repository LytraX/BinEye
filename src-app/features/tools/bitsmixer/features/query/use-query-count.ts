/**
 * A Query node's count (task 121; UI.md, "The Query node"): its `count` port (a number value),
 * asked after every sync, so it follows the expression as it's typed. A newer sync cancels the
 * older request; the engine cancels the older run itself, as the expression's change takes its
 * key out of the graph (ENGINE.md, "Generations, cancel, states and progress").
 */
import { useEffect, useState } from 'react';
import { BmError } from '@shared/bitsmixer/client/errors';
import type { BmErrorInfo } from '@shared/bitsmixer/client/types';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { numberText } from '@/bitsmixer/features/tree/pin-model';

export const QUERY_OP = 'parse.record.query';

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

/** The count of a Query node; `active` false while it has no input (nothing is asked) */
export function useQueryCount(nodeId: string, active: boolean): QueryCount {
  const synced = useEngineStore(s => s.synced);
  const [count, setCount] = useState<QueryCount>({ state: 'idle' });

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
          // Stale or cancelled: the next sync asks again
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
  }, [nodeId, active, synced]);

  return count;
}

/**
 * The counts of several Query ops (a row menu's hidden queries, task 121 part 3), asked after
 * every sync while `active`
 */
export function useQueryCounts(ids: readonly string[], active: boolean): QueryCount[] {
  const synced = useEngineStore(s => s.synced);
  const key = ids.join('|');
  const [counts, setCounts] = useState<Record<string, QueryCount>>({});

  useEffect(() => {
    if (!active || !key) {
      setCounts({});
      return;
    }
    const list = key.split('|');
    let gone = false;
    const cancels: (() => void)[] = [];
    void runtime.ensureClient().then(client => {
      if (gone) return;
      for (const id of list) {
        const r = client.request(id, 'count', 0, 16, { priority: 11 });
        cancels.push(() => r.cancel());
        r.result.then(
          w => {
            const n = countOf(w.bytes);
            if (!gone && n !== null) setCounts(c => ({ ...c, [id]: { state: 'value', count: n } }));
          },
          (e: unknown) => {
            if (gone || !(e instanceof BmError)) return;
            if (e.code !== 'op-error' && e.code !== 'refused') return;
            // Asked before the sync that adds it: the sync asks again
            if (e.key === 'engine.errors.graphUnknownNode') return;
            const error = { key: e.key ?? 'engine.errors.ioError', values: e.values ?? {} };
            setCounts(c => ({ ...c, [id]: { state: 'error', error } }));
          }
        );
      }
    });
    return () => {
      gone = true;
      for (const c of cancels) c();
    };
  }, [key, active, synced]);

  return ids.map(id => counts[id] ?? { state: 'running', last: null });
}

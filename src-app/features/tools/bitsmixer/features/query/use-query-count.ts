/**
 * A Query node's count (UI.md, "The Query node"): its `count` port (a number value),
 * asked after every sync, so it follows the expression as it's typed. A newer sync cancels the
 * older request; the engine cancels the older run itself, as the expression's change takes its
 * key out of the graph (ENGINE.md, "Generations, cancel, states and progress").
 */
import { useEffect, useRef, useState } from 'react';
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
 * runs another expression, the count of the one before isn't shown for it, and the id is held
 * (not asked: an answer would be the old expression's) until the engine's op runs the new one.
 * The hold also ends when the engine refused the op's edit (the refusal is the count's error) and,
 * for an op the engine doesn't have, when its sync next has nothing more to send
 */
export function useQueryCounts(probes: readonly QueryProbe[], active: boolean): QueryCount[] {
  // Asked again once per settled batch: the sync's new generation comes with it, published just
  // before it, so following both would ask twice
  // With nothing to count, a settled sync changes nothing here: the view holding this isn't drawn
  // again for it
  const settled = useEngineStore(s => (probes.length ? s.settled : 0));
  const refused = useEngineStore(s => s.refusedProbes);
  const key = JSON.stringify(probes.map(p => [p.id, p.expression]));
  const [counts, setCounts] = useState<Record<string, QueryCount>>({});
  /** Each probe id's expression when last seen */
  const expressions = useRef(new Map<string, string>());
  /** A held probe id, with the `settled` it was held at */
  const holding = useRef(new Map<string, number>());

  useEffect(() => {
    const list = JSON.parse(key) as [string, string][];
    for (const [id, expression] of list) {
      const before = expressions.current.get(id);
      if (before !== undefined && before !== expression) holding.current.set(id, settled);
      expressions.current.set(id, expression);
    }
    const refusals: Record<string, QueryCount> = {};
    for (const [id, expression] of list) {
      const at = holding.current.get(id);
      if (at === undefined) continue;
      const engine = runtime.engineParam(id, 'expression');
      if (engine === expression) holding.current.delete(id);
      else if (refused[id])
        refusals[countKey(id, expression)] = { state: 'error', error: refused[id] };
      else if (engine === undefined && settled !== at) holding.current.delete(id);
    }
    if (Object.keys(refusals).length) setCounts(c => ({ ...c, ...refusals }));
    if (!active || !list.length) {
      setCounts(c => (Object.keys(c).length ? {} : c));
      return;
    }
    let gone = false;
    const cancels: (() => void)[] = [];
    void runtime.ensureClient().then(client => {
      if (gone) return;
      for (const [id, expression] of list) {
        if (holding.current.has(id)) continue;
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
  }, [key, active, settled, refused]);

  return probes.map(p => counts[countKey(p.id, p.expression)] ?? { state: 'running', last: null });
}

function countKey(id: string, expression: string): string {
  return JSON.stringify([id, expression]);
}

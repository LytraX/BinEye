/**
 * The Check monitor's count of failures, as its output gives it.
 */
import { useEffect, useState } from 'react';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { CHECK_FAILURES, summaryId } from '@shared/tools/bitsmixer/projection/check';
import { valueWords } from './check-words';

/**
 * The summary's failures (its second output), read by its own window when its key or its value
 * changes. A count is shown only beside the summary it was read for: while the next is read, `…`,
 * never the last one next to a newer "passed". A refresh with the same key and value (a new object
 * for the same result) keeps the count
 */
export function useFailuresCount(check: string): string | null {
  const id = summaryId(check);
  const key = useEngineStore(s => s.keys[id]);
  // The summary's result, kept as the same object while a refresh brings an equal one
  const fresh = useEngineStore(s => s.results[id]);
  const [value, setValue] = useState(fresh);
  if (fresh !== value && !sameResult(fresh, value)) setValue(fresh);
  const [n, setN] = useState<{
    key: unknown;
    value: StripResult | undefined;
    text: string | null;
  } | null>(null);
  useEffect(() => {
    let gone = false;
    void import('@/bitsmixer/engine/runtime').then(({ runtime }) =>
      runtime.ensureClient().then(async client => {
        try {
          const w = await client.request(id, CHECK_FAILURES, 0, 16, { priority: 2 }).result;
          const text = valueWords({ type: 'number', head: w.bytes, size: w.size });
          if (!gone) setN({ key, value, text });
        } catch {
          if (!gone) setN({ key, value, text: null });
        }
      })
    );
    return () => {
      gone = true;
    };
  }, [id, key, value]);
  return n && n.key === key && n.value === value ? n.text : null;
}

/** Whether two strip results say the same: their state, size, error and first bytes */
export function sameResult(x: StripResult | undefined, y: StripResult | undefined): boolean {
  if (!x || !y) return x === y;
  if (x.state !== y.state || x.size !== y.size || x.error?.key !== y.error?.key) return false;
  if (x.head.length !== y.head.length) return false;
  for (let i = 0; i < x.head.length; i++) if (x.head[i] !== y.head[i]) return false;
  return true;
}

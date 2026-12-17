/**
 * What a failing Check row found, read again when the row's result changes (its value key): the
 * reading is `readRowFacts`'s
 */
import { useEffect, useState } from 'react';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import type { CheckRow, RowEnds } from '@shared/tools/bitsmixer/projection/check';
import type { RowFacts } from '@shared/tools/bitsmixer/check/check-words';
import { readRowFacts } from '@shared/tools/bitsmixer/check/row-facts';

/**
 * The facts of a failing row (null while they're read, or for a row that passed). `subject` is the
 * type the test sees (an item's for a list's items); `leftType` the left value's own
 */
export function useRowFacts(
  check: string,
  row: CheckRow,
  ends: RowEnds | undefined,
  subject: string,
  failed: boolean
): RowFacts | null {
  const key = useValueKey(ends?.final ?? null);
  const [facts, setFacts] = useState<RowFacts | null>(null);
  /** Bumped to ask again: the engine restarted, or an edit made a read stale */
  const [retry, setRetry] = useState(0);
  const shape = JSON.stringify([row.what, row.test, row.quant, row.n, row.against]);
  useEffect(() => {
    if (!failed || !ends) {
      setFacts(null);
      return;
    }
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void runtime.ensureClient().then(async client => {
      try {
        const f = await readRowFacts(client, check, row, ends, subject, () => gone);
        if (!f) return;
        if (!gone) setFacts(f);
      } catch (e) {
        if (gone || !(e instanceof BmError)) return;
        setFacts({});
        if (isRetryable(e))
          timer = setTimeout(() => setRetry(n => n + 1), e.code === 'stale' ? 20 : 100);
      }
    });
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // shape: the row's own fields; key: its result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    failed,
    key,
    shape,
    ends?.final,
    ends?.test,
    ends?.left.node,
    ends?.right?.node,
    subject,
    retry,
  ]);
  return facts;
}

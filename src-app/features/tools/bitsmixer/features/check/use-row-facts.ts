/**
 * What a failing Check row found, read again when the row's result changes (its value key): the
 * reading is `readRowFacts`'s
 */
import { useEffect, useState } from 'react';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useIsLate } from '@/bitsmixer/features/nodes/use-is-late';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { OLD_RESULT_MS } from '@/bitsmixer/stores/old-results';
import type { CheckRow, RowEnds } from '@shared/tools/bitsmixer/projection/check';
import type { RowFacts } from '@shared/tools/bitsmixer/check/check-words';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import { readRowFacts } from '@shared/tools/bitsmixer/check/row-facts';

/**
 * The facts of a failing row (null while they're read, or for a row that passed). They stay with a result of
 * older inputs, and a moment longer, as the next result's come right behind it. `subject` is the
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
  const resultKey = useEngineStore(s => ends && s.results[ends.final]?.key) ?? key;
  const isOld = key !== undefined && resultKey !== key;
  const [read, setRead] = useState<{ of: string | undefined; facts: RowFacts } | null>(null);
  /** Bumped to ask again: the engine restarted, or an edit made a read stale */
  const [retry, setRetry] = useState(0);
  const shape = JSON.stringify([row.what, row.test, row.quant, row.n, row.against]);
  useEffect(() => {
    if (!failed || !ends) {
      setRead(null);
      return;
    }
    if (isOld) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    void runtime.ensureClient().then(async client => {
      try {
        const f = await readRowFacts(client, check, row, ends, subject, () => gone);
        if (!f) return;
        if (!gone) setRead({ of: key, facts: f });
      } catch (e) {
        if (gone || !(e instanceof BmError)) return;
        const isCovered = e.key !== undefined && errorKind(e.key) === 'covered';
        setRead({ of: key, facts: isCovered ? { covered: true } : {} });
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
    isOld,
    shape,
    ends?.final,
    ends?.test,
    ends?.left.node,
    ends?.right?.node,
    subject,
    retry,
  ]);
  const isTheirs = !read || read.of === resultKey;
  const isLate = useIsLate(isTheirs, OLD_RESULT_MS);
  return isTheirs || !isLate ? (read?.facts ?? null) : null;
}

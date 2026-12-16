/**
 * The Tree monitor and the other views on the same bytes: the selected row's bytes marked in them, the
 * row opened for a byte picked in one, and a query's matches marked in the rows.
 */
import { useEffect, useMemo } from 'react';
import type { RecordItem } from '@shared/tools/bitsmixer/record/record';
import { deepestPath } from '@/bitsmixer/features/tree/locate';
import type { useOpenTree } from '@/bitsmixer/features/tree/use-open-tree';
import type { RecordView } from '@/bitsmixer/features/tree/use-record';
import { matchKey, recordSources, useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

/** Gives whether a row's item is a match of the query, when there are matches */
export function useTreeHighlight({
  node,
  slot,
  endNode,
  record,
  sel,
  made,
  reveal,
}: {
  node: { id: string };
  slot: boolean;
  endNode: string | null;
  record: RecordView;
  /** The selected row's item */
  sel: { item: RecordItem } | null;
  /** The op wrote it: nothing of the input to mark */
  made: boolean;
  reveal: ReturnType<typeof useOpenTree>['reveal'];
}) {
  // ---- highlighting (part 5): the selected row's bytes in the hex and text monitors ----
  // The values the offsets are in: the record, the records a Query read (its matches
  // share their source), and the bytes Parse JSON read (a record starts with them)
  const valuesKey = useSheetStore(s => (slot ? '' : recordSources(s, endNode).join('|')));
  const selOffset = sel?.item.offset ?? -1;
  const selLength = sel?.item.length ?? 0;
  useEffect(() => {
    if (made || selOffset < 0 || !valuesKey) return;
    const range = {
      values: valuesKey.split('|'),
      offset: selOffset,
      length: selLength,
      tree: node.id,
    };
    useHighlight.getState().setRange(range);
    return () => {
      // Only its own: the same view in the sidebar may have marked a row since
      const h = useHighlight.getState();
      if (h.range === range) h.setRange(null);
    };
  }, [selOffset, selLength, valuesKey, node.id, made]);
  // A byte picked in a hex monitor on one of them: the deepest row that holds it
  const pick = useHighlight(s =>
    s.pick && valuesKey.split('|').includes(s.pick.value) ? s.pick : null
  );
  // A Query node's matches, while its field has the focus: marked, and the folds
  // opened to the first
  const matches = useHighlight(s =>
    s.matches && valuesKey && s.matches.values.some(v => valuesKey.split('|').includes(v))
      ? s.matches
      : null
  );
  const firstMatch = matches?.first ?? null;
  useEffect(() => {
    if (!firstMatch || !record.trailer) return;
    let gone = false;
    void deepestPath(record, firstMatch.offset).then(p => {
      if (!gone && p) reveal(p);
    });
    return () => {
      gone = true;
    };
    // A new first match only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstMatch?.offset, firstMatch?.length, !!record.trailer]);
  const isMatched = useMemo(
    () =>
      matches ? (it: RecordItem) => matches.keys.has(matchKey(it.offset, it.length)) : undefined,
    [matches]
  );
  useEffect(() => {
    if (!pick || !record.trailer) return;
    let gone = false;
    void deepestPath(record, pick.offset).then(p => {
      if (!gone && p) reveal(p);
    });
    return () => {
      gone = true;
    };
    // A new pick only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.seq]);
  return isMatched;
}

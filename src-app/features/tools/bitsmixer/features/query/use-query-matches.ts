/**
 * A Query node's matches, while its field has the focus (UI.md, "The Query node"): its
 * output record read through windows (the trailer, the root, the first MATCHES_MARKED match items:
 * 128 KiB at most), into the highlight store, so every Tree monitor on the same offsets marks them
 * and opens its folds to the first, and the hex and text monitors outline the first. Nothing is
 * read while the field doesn't have the focus.
 */
import { useEffect, useMemo } from 'react';
import { isContainer } from '@shared/tools/bitsmixer/record/record';
import { useRecord, type RecordEnd } from '@/bitsmixer/features/tree/use-record';
import {
  MATCHES_MARKED,
  matchKey,
  recordSources,
  useHighlight,
  useMarksGoWith,
} from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

export function useQueryMatches(nodeId: string, focused: boolean): void {
  const end = useMemo<RecordEnd | null>(
    () => (focused ? { node: nodeId } : null),
    [focused, nodeId]
  );
  const record = useRecord(end);
  const valuesKey = useSheetStore(s => recordSources(s, nodeId).join('|'));
  const t = record.trailer;
  const root = t ? record.item(t.root) : undefined;
  const marked = root && isContainer(root) ? Math.min(root.count, MATCHES_MARKED) : 0;

  // The match items asked for (a run: the root's children are side by side)
  useEffect(() => {
    if (!focused || !t) return;
    if (!root) {
      record.want([t.root], []);
      return;
    }
    const want: number[] = [];
    for (let k = 0; k < marked; k++) want.push(root.first + k);
    record.want(want, []);
    // record.version: a page came
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, t, root?.first, marked, record.version]);

  useEffect(() => {
    if (!focused || !t || !root || record.stale) return;
    const keys = new Set<string>();
    let first: { offset: number; length: number } | null = null;
    for (let k = 0; k < marked; k++) {
      const it = record.item(root.first + k);
      if (!it) return; // not all here yet: the next page brings the rest
      keys.add(matchKey(it.offset, it.length));
      if (k === 0) first = { offset: it.offset, length: it.length };
    }
    const values = valuesKey.split('|').filter(Boolean);
    useHighlight.getState().setMatches({ query: nodeId, values, keys, first });
    if (first) {
      useHighlight
        .getState()
        .setRange({ values, offset: first.offset, length: first.length, tree: nodeId });
    }
    // record.version: the items came
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused, t, root, marked, record.version, record.stale, valuesKey, nodeId]);

  useMarksGoWith(nodeId);
  // The focus gone: the marks go
  useEffect(() => {
    if (focused) return;
    const h = useHighlight.getState();
    if (h.matches?.query === nodeId) h.setMatches(null);
    if (h.range?.tree === nodeId) h.setRange(null);
  }, [focused, nodeId]);
}

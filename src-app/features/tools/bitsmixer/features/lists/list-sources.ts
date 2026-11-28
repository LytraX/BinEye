/**
 * Where a list's items are ranges of a source (task 131; UI.md, "Lists"): Split's and Chunk's lists
 * share their input as their payload, and Query's Values as bytes the record's source, so an
 * item's offset is that value's too. The hex and text views on those values mark an item there:
 * a Tree view's selected item, and an item's error in a run per item (`useItemErrorHighlight`, as
 * a parser's error marks its byte, task 124).
 */
import { useEffect } from 'react';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { recordSources, useHighlight } from '@/bitsmixer/stores/highlight';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { BmSheet } from '@/bitsmixer/stores/types';

/** The ops whose list shares its input as its payload: its items' offsets are the input's */
const SPLITTING_OPS = new Set(['list.split.split', 'list.split.chunk']);
/** Slice list and Reverse list share their input list's payload: the same offsets */
const SHARING_OPS = new Set(['list.shape.slice', 'list.shape.reverse']);

/**
 * The engine nodes whose values a list's item offsets are in, from the list's own node: the list,
 * through Slice list and Reverse list to the list they read, then Split's or Chunk's input (and
 * on, as a record's sources go), or Query's record's sources for Values as bytes. Just the list
 * when its items aren't ranges of a source (made per item): the caller knows from its trailer
 */
export function listSources(sheet: Pick<BmSheet, 'nodes' | 'edges'>, listNode: string): string[] {
  const out: string[] = [];
  let at: string | null = listNode;
  for (let guard = 0; at && guard < 64; guard++) {
    out.push(at);
    const n = sheet.nodes.find(x => x.id === at);
    if (n?.kind !== 'op') break;
    const e = sheet.edges.find(x => x.to.node === n.id && x.to.port === 'in');
    if (!e) break;
    const from = engineEndOf(sheet as BmSheet, e.from)?.node;
    if (!from) break;
    if (SHARING_OPS.has(n.op)) {
      at = from;
      continue;
    }
    if (SPLITTING_OPS.has(n.op)) {
      out.push(from);
      break;
    }
    if (n.op === 'parse.record.query') {
      out.push(...recordSources(sheet as BmSheet, from));
      break;
    }
    break;
  }
  return [...new Set(out)];
}

/** An item's range in an error of a run per item (its values `itemOffset`, `itemLength`) */
export function itemRangeOf(values: Record<string, string> | undefined) {
  if (!values || values.itemOffset === undefined || values.itemLength === undefined) return null;
  const offset = Number(values.itemOffset);
  const length = Number(values.itemLength);
  if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length)) return null;
  return { offset, length, port: values.itemPort ?? 'in' };
}

/**
 * While a node run per item has an item's error whose item is a range of a source, the hex and
 * text views on that source mark the item and scroll to it. The mark goes when the error does
 */
export function useItemErrorHighlight(nodeId: string): void {
  const error = useEngineStore(s => {
    const r = s.results[nodeId];
    const e = s.status[nodeId]?.state === 'error' ? s.status[nodeId]?.error : r?.error;
    return e && (!e.node || e.node === nodeId) ? e : undefined;
  });
  const range = itemRangeOf(error?.values);
  const key = range ? `${range.port}:${range.offset}:${range.length}` : '';
  const values = useSheetStore(s => {
    if (!range) return '';
    const e = s.edges.find(x => x.to.node === nodeId && x.to.port === range.port);
    const end = e && engineEndOf(s, e.from);
    return end ? listSources(s, end.node).join('|') : '';
  });
  useEffect(() => {
    const h = useHighlight.getState();
    if (range && values) {
      h.setRange({
        values: values.split('|'),
        offset: range.offset,
        length: Math.max(1, range.length),
        tree: nodeId,
      });
    } else if (h.range?.tree === nodeId) {
      h.setRange(null);
    }
    // key stands for the range
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, values, nodeId]);
  useEffect(
    () => () => {
      const h = useHighlight.getState();
      if (h.range?.tree === nodeId) h.setRange(null);
    },
    [nodeId]
  );
}

/**
 * A click on a failing Check row marks the value that decided it in the Hex, Text and Tree views
 * showing it.
 */
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useHighlight, recordSources } from '@/bitsmixer/stores/highlight';
import type { CheckRow, RowEnds } from '@shared/tools/bitsmixer/projection/check';
import { listSources } from '@/bitsmixer/features/lists/list-sources';
import { useRowFacts } from './use-row-facts';

/**
 * A click on a failing row marks what decided it (design section 5), as a Tree view's row does: the
 * bytes where two values differ, a list's item in its source, a path's match in its record
 */
export function useRowHighlight(
  check: string,
  row: CheckRow,
  ends: RowEnds | undefined,
  facts: ReturnType<typeof useRowFacts>,
  failed: boolean
): () => void {
  return () => {
    if (!failed || !ends || !facts) return;
    const sheet = useSheetStore.getState();
    const e = sheet.edges.find(x => x.to.node === check && x.to.port === row.what.input);
    if (!e) return;
    const src = engineEndOf(sheet, e.from)?.node;
    if (!src) return;
    if (facts.same !== undefined && row.what.prop === 'value') {
      useHighlight
        .getState()
        .setRange({ values: [src], offset: facts.same, length: 1, tree: check });
      return;
    }
    // starts with and ends with: the compared range at the value's start or end
    if (facts.edgeRange && row.what.prop === 'value') {
      useHighlight.getState().setRange({ values: [src], ...facts.edgeRange, tree: check });
      return;
    }
    if (facts.item && row.what.prop === 'items') {
      void import('@/bitsmixer/engine/runtime').then(({ runtime }) =>
        runtime.ensureClient().then(async client => {
          const { readListInfo, readListItem } = await import(
            '@/bitsmixer/features/lists/use-list'
          );
          const info = await readListInfo(client, src, e.from.port);
          if (!info || !facts.item) return;
          const it = await readListItem(client, src, e.from.port, info, facts.item.index, 1);
          if (!it) return;
          useHighlight.getState().setRange({
            values: info.source ? listSources(sheet, src) : [src],
            offset: it.offset,
            length: it.length,
            tree: check,
          });
        })
      );
      return;
    }
    if (facts.item && row.what.prop === 'path' && ends.query) {
      const q = ends.query;
      void import('@/bitsmixer/engine/runtime').then(({ runtime }) =>
        runtime.ensureClient().then(async client => {
          const { readMatchRange } = await import('./match-range');
          const r = await readMatchRange(client, q, facts.item?.index ?? 0);
          if (!r) return;
          useHighlight.getState().setRange({
            values: recordSources(sheet, src),
            offset: r.offset,
            length: r.length,
            tree: check,
          });
          // A Tree view showing the record selects the match's row, as a byte clicked in a Hex
          // view does
          useHighlight.getState().pickByte(src, r.offset);
        })
      );
    }
  };
}

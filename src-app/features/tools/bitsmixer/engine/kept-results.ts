/**
 * Which results outlive an edit of the sheet.
 */
import { currentSheet } from '@/bitsmixer/stores/sheet-store';
import {
  entropyId,
  hiddenOwner,
  textDetectId,
  frequencyId,
  isImagePixelsNode,
  isRecordJsonNode,
  isReplyPartNode,
  isVariableTextNode,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import { isConverterNode } from '@shared/tools/bitsmixer/projection/converters';
import { ROW_ROLES, rowNodeId, summaryId } from '@shared/tools/bitsmixer/projection/check';
import { pinNodeId, viewItemId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { diffHiddenIds } from '@shared/tools/bitsmixer/projection/diff';

/**
 * The results a sheet edit keeps: its nodes', and the hidden ops each node owns while it is there
 * (a pin's, a monitor's, a wire's converter, a record's JSON, an image's rows); the rest go, as node ids repeat
 * between sheets
 */
export function keptResults(
  nodes: ReturnType<typeof currentSheet>['nodes'],
  resultIds: Iterable<string>
): Set<string> {
  // A pin's hidden op keeps its result while its pin is there
  const kept = new Set(nodes.map(n => n.id));
  for (const n of nodes) {
    if (n.kind === 'monitor.tree') for (const p of n.pins) kept.add(pinNodeId(n.id, p.id));
    // A Text view's item of a list, and its Auto's Detect encoding
    if (n.kind === 'monitor.text') {
      kept.add(viewItemId(n.id));
      kept.add(textDetectId(n.id));
    }
    // The Entropy view's ops, and its item of a list
    if (n.kind === 'monitor.entropy') {
      kept.add(viewItemId(n.id));
      kept.add(entropyId(n.id));
      kept.add(frequencyId(n.id));
    }
    // A Diff monitor's diff, and each side's Auto, Decode text and line index
    if (n.kind === 'monitor.diff') for (const id of diffHiddenIds(n.id)) kept.add(id);
    // A Check monitor's summary and its rows' ops
    if (n.kind === 'monitor.check') {
      kept.add(summaryId(n.id));
      for (const r of n.rows) for (const role of ROW_ROLES) kept.add(rowNodeId(n.id, r.id, role));
    }
  }
  // A wire's converter, a record's JSON, an image's rows and a reply's parts keep their strips while their node is there: an
  // edit that leaves the graph as it was (a value written again) brings no sync to ask them
  // again, and one that removes them syncs, and the sync drops what the engine no longer has
  for (const id of resultIds) {
    if (
      !isConverterNode(id) &&
      !isRecordJsonNode(id) &&
      !isImagePixelsNode(id) &&
      !isReplyPartNode(id) &&
      !isVariableTextNode(id)
    )
      continue;
    if (kept.has(hiddenOwner(id))) kept.add(id);
  }
  return kept;
}

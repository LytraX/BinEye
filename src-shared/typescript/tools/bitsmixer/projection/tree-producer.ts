import { canonicalJson } from '../../../format/bitsmixer/chains';
import {
  TREE_VERSION,
  treeChildren,
  treeKeyUsesValue,
  treeNameMissing,
  treeRowPorts,
  type TreeRow,
} from './tree-rows';

/** Project row identities to the engine's compact, positional slots. */
export function treeProducer(rows: readonly TreeRow[]) {
  const children = treeChildren(rows);
  const slots = new Map<string, string>();
  const visit = (row: TreeRow, parent?: TreeRow): Record<string, unknown> => {
    const result: Record<string, unknown> = { kind: row.kind };
    if (parent?.kind === 'object') {
      if (row.wiredName) {
        if (row.keyText !== undefined) result.name = row.keyText;
      } else result.name = row.name ?? '';
    }
    for (const port of treeRowPorts(row, parent)) {
      const index = slots.size;
      slots.set(port.id, 'slot' + (index + 1));
      result[port.role === 'name' ? 'nameSlot' : 'slot'] = index;
    }
    if (row.bytesPending) result.bytes = 'detect';
    else if (row.wiredValue && row.bytes && row.bytes !== 'base64') result.bytes = row.bytes;
    if (row.wiredValue && row.missing && row.missing !== 'fail') result.missing = row.missing;
    if (
      (result.nameSlot !== undefined || (parent?.kind === 'object' && treeKeyUsesValue(row))) &&
      treeNameMissing(row) !== 'fail'
    )
      result.nameMissing = treeNameMissing(row);
    if (row.wiredValue) {
      if (row.valueText !== undefined) result.value = row.valueText;
    } else {
      if (row.kind === 'text' || row.kind === 'number' || row.kind === 'bool')
        result.value = row.value;
    }
    if (row.kind === 'object' || row.kind === 'array')
      result.children = (children.get(row.id) ?? []).map(child => visit(child, row));
    if (row.kind === 'array' && row.perItem && !row.wiredValue) result.perItem = true;
    return result;
  };
  const template = canonicalJson({ treeVersion: TREE_VERSION, outline: visit(rows[0]) });
  return { template, slots };
}

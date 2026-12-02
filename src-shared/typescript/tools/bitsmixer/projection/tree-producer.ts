import { canonicalJson } from '../../../format/bitsmixer/chains';
import {
  TREE_VERSION,
  treeChildren,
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
    if (parent?.kind === 'object' && !row.wiredName) result.name = row.name ?? '';
    const ports = treeRowPorts(row, parent);
    const textSlots: Record<string, number> = Object.create(null);
    for (const port of ports) {
      const index = slots.size;
      slots.set(port.id, `slot${index + 1}`);
      if (port.role === 'name') result.nameSlot = index;
      else if (port.role === 'value') result.slot = index;
      else if (port.label !== undefined) textSlots[port.label] = index;
    }
    if (Object.keys(textSlots).length) result.slots = textSlots;
    if ((row.kind === 'input' || result.slots) && row.bytes && row.bytes !== 'base64')
      result.bytes = row.bytes;
    if (ports.some(port => port.role !== 'name') && row.missing && row.missing !== 'fail')
      result.missing = row.missing;
    if (result.nameSlot !== undefined) {
      const rule = treeNameMissing(row);
      const inherited = result.missing === 'omit' ? 'omit' : 'fail';
      if (rule !== inherited) result.nameMissing = rule;
    }
    if (row.kind === 'text' || row.kind === 'number' || row.kind === 'bool')
      result.value = row.value;
    if (row.kind === 'object' || row.kind === 'array')
      result.children = (children.get(row.id) ?? []).map(child => visit(child, row));
    if (row.kind === 'array' && row.perItem) result.perItem = true;
    return result;
  };
  const template = canonicalJson({ treeVersion: TREE_VERSION, root: visit(rows[0]) });
  return { template, slots };
}

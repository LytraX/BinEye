/**
 * A node's page in the documentation: an op's, or its kind's; null for a chain and a
 * Variables node, which have none, and for what this version doesn't know.
 */
import { opAddress, referenceAddress } from '@shared/docs/address';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { opFolderOf, specOf } from '@shared/tools/bitsmixer/ops';
import { NODE_ENTRIES, NODE_PAGES } from '@shared/tools/bitsmixer/node-entries';

export function nodePage(node: BmUiNode): string | null {
  if (node.kind === 'chain' || node.kind === 'opaque' || node.kind === 'variables') return null;
  if (node.kind !== 'op')
    return referenceAddress('en', 'bitsmixer', NODE_PAGES, NODE_ENTRIES[node.kind].page);
  const folder = opFolderOf(node.op);
  return folder && !specOf(node.op)?.internal ? opAddress('en', folder) : null;
}

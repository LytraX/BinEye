/**
 * Naming a node, or a chain's port, as typed in its editor: the rules of a name, and one name for
 * one node of the sheet. Only a changed name is checked, so a document's that breaks a rule, or that
 * two nodes have, can be confirmed as it is.
 */
import { isNameable, portNames, storedName } from '@shared/tools/bitsmixer/projection/node-names';
import { cleanName, namesOf } from '@shared/utils/names';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nameRefusal } from '@features/node-canvas/nodes/name-editor';
import { shownChain } from './open-chain';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';

/** Whether the node has a name to edit: its own, or its port's */
export function canRename(node: BmUiNode): boolean {
  return isNameable(node) || node.kind === 'chainInput' || node.kind === 'chainOutput';
}

/** The name its editor starts with */
export function editedName(node: BmUiNode): string {
  if (node.kind === 'chainInput' || node.kind === 'chainOutput') return node.raw.name;
  return isNameable(node) ? (node.name ?? '') : '';
}

/**
 * Gives the node the name typed, an empty one taking it away (a port keeps the one it has). The
 * answer is why it can't have it, in words, or null
 */
export function nameNode(id: string, text: string): string | null {
  const store = useSheetStore.getState();
  const node = store.nodes.find(n => n.id === id);
  if (!node || !canRename(node) || text === editedName(node)) return null;
  const name = cleanName(text);
  const port = node.kind === 'chainInput' || node.kind === 'chainOutput' ? node.kind : null;
  if (!name) {
    if (!port) store.setNodeName(id, undefined);
    return null;
  }
  const refusal = port
    ? nameRefusal(
        name,
        portNames(store.nodes, port, id),
        port === 'chainInput' ? 'inputTaken' : 'outputTaken'
      )
    : nameRefusal(name, namesOf(store.nodes, storedName, id), 'nodeTaken');
  if (refusal !== null) return refusal;
  if (port) store.setBoundary(id, { name });
  else store.setNodeName(id, name);
  return null;
}

/** What a script finds the node by: its id, under its sheet's (or the chain's shown) */
export function nodeAddress(id: string): string {
  return `${shownChain()?.id ?? useSheetsStore.getState().activeId}/${id}`;
}

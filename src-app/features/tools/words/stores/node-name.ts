/**
 * Naming a node of the shown calculator, as typed in its editor: the rules of a name, and one name
 * for one node of the sheet. Only a changed name is checked, so a document's that breaks a rule, or
 * that two nodes have, can be confirmed as it is.
 */
import { isNameable, storedName } from '@shared/tools/words/domain/node-names';
import { cleanName, namesOf } from '@shared/utils/names';
import { nameRefusal, openNameEditor } from '@features/node-canvas/nodes/name-editor';
import { unnamedTitle } from '../features/calculator/node-types/node-titles';
import { getCalculatorNodes, useCalculatorStore } from './calculator-store';
import { useDocumentStore } from './document-store';

/**
 * Gives the node the name typed, an empty one taking it away. The answer is why it can't have it, in
 * words, or null
 */
export function nameNode(id: string, text: string): string | null {
  const nodes = getCalculatorNodes();
  const node = nodes.find(n => n.id === id);
  if (!node || !isNameable(node) || text === (node.name ?? '')) return null;
  const name = cleanName(text);
  const refusal = name ? nameRefusal(name, namesOf(nodes, storedName, id), 'nodeTaken') : null;
  if (refusal !== null) return refusal;
  useDocumentStore
    .getState()
    .setNodeName(useCalculatorStore.getState().sheetId, id, name || undefined);
  return null;
}

/** Opens the editor of a node's name over its title; nothing for a kind without one */
export function renameNode(id: string): void {
  const node = getCalculatorNodes().find(n => n.id === id);
  if (!node || !isNameable(node)) return;
  openNameEditor(id, {
    value: node.name ?? '',
    placeholder: unnamedTitle(node),
    onName: text => nameNode(id, text),
  });
}

/** What a script finds the node by: its id, under its sheet's */
export function nodeAddress(id: string): string {
  return `${useCalculatorStore.getState().sheetId}/${id}`;
}

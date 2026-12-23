/** Naming a node of the shown calculator, as typed in its editor (tools/words/edit/node-name.ts) */
import i18n from 'i18next';
import { isNameable } from '@shared/tools/words/domain/node-names';
import { naming } from '@shared/tools/words/edit/node-name';
import { openNameEditor } from '@features/node-canvas/nodes/name-editor';
import { unnamedTitle } from '@shared/tools/words/node-titles';
import { getCalculatorNodes, useCalculatorStore } from './calculator-store';
import { useDocumentStore } from './document-store';

/**
 * Gives the node the name typed, an empty one taking it away. The answer is why it can't have it, in
 * words, or null
 */
export function nameNode(id: string, text: string): string | null {
  const named = naming(getCalculatorNodes(), id, text);
  if (named === null) return null;
  if ('refused' in named) return i18n.t(named.refused.key, named.refused.values);
  useDocumentStore.getState().setNodeName(useCalculatorStore.getState().sheetId, id, named.name);
  return null;
}

/** Opens the editor of a node's name over its title; false for a kind without one */
export function renameNode(id: string): boolean {
  const node = getCalculatorNodes().find(n => n.id === id);
  if (!node || !isNameable(node)) return false;
  openNameEditor(id, {
    value: node.name ?? '',
    placeholder: unnamedTitle(node),
    onName: text => nameNode(id, text),
  });
  return true;
}

/** What a script finds the node by: its id, under its sheet's */
export function nodeAddress(id: string): string {
  return `${useCalculatorStore.getState().sheetId}/${id}`;
}

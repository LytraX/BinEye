/** Naming a node, or a chain's port, of the sheet shown, as typed in its editor */
import i18n from 'i18next';
import { naming } from '@shared/tools/bitsmixer/edit/node-name';
import { shownChain } from './open-chain';
import { useSheetStore } from './sheet-store';
import { useSheetsStore } from './sheets-store';

/**
 * Gives the node the name typed, an empty one taking it away (a port keeps the one it has). The
 * answer is why it can't have it, in words, or null
 */
export function nameNode(id: string, text: string): string | null {
  const store = useSheetStore.getState();
  const named = naming(store.nodes, id, text);
  if (!named) return null;
  if ('refused' in named) return i18n.t(named.refused.key, named.refused.values);
  if (named.port) store.setBoundary(id, { name: named.name });
  else store.setNodeName(id, named.name);
  return null;
}

/** What a script finds the node by: its id, under its sheet's (or the chain's shown) */
export function nodeAddress(id: string): string {
  return `${shownChain()?.id ?? useSheetsStore.getState().activeId}/${id}`;
}

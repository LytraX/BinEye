/** What BitsMixer offers for the selected nodes */
import type { ReactElement } from 'react';
import { connectAction, selectionActionItem } from '@features/node-canvas/nodes/selection-actions';
import { selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';

const connect = (ids: readonly string[]) =>
  connectAction(ids, useSheetStore.getState, connected => {
    useSheetStore.getState().setSelected(connected);
    selectionSettled();
  });

/** *Select connected nodes* for a node's menu: from the selection when the node is of it */
export function connectedItem(nodeId: string, close: () => void): ReactElement {
  const { selected } = useSheetStore.getState();
  return selectionActionItem(connect(selected.includes(nodeId) ? selected : [nodeId]), close);
}

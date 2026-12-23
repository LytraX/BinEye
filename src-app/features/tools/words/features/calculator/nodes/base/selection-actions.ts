/** What the calculator offers for the selected nodes */
import type { ReactElement } from 'react';
import { connectAction, selectionActionItem } from '@features/node-canvas/nodes/selection-actions';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { sheetEdges, sheetNodes } from '../../hooks/sheet-values';

function shownSheet() {
  const sheet = selectCalculatorSheet(
    useDocumentStore.getState(),
    useCalculatorStore.getState().sheetId
  );
  return { nodes: sheetNodes(sheet), edges: sheetEdges(sheet) };
}

const connect = (ids: readonly string[]) =>
  connectAction(ids, shownSheet, connected => useCalculatorStore.getState().setSelected(connected));

/** *Select connected nodes* for a node's menu: from the selection when the node is of it */
export function connectedItem(nodeId: string, close: () => void): ReactElement {
  const { selected } = useCalculatorStore.getState();
  return selectionActionItem(connect(selected.includes(nodeId) ? selected : [nodeId]), close);
}

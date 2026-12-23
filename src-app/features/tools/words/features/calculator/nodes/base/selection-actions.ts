/** What the calculator offers for the selected nodes, in the menu of each and on their bar */
import i18n from 'i18next';
import { LuWaypoints } from 'react-icons/lu';
import {
  connectAction,
  deleteAction,
  nodeSelectionItems,
  type SelectionOffer,
} from '@features/node-canvas/nodes/selection-actions';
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

export const selectionActions = (ids: readonly string[]) => [
  {
    ...connect(ids),
    bar: { label: i18n.t('ui.selection.connectedShort'), icon: LuWaypoints, worded: true },
  },
  deleteAction(ids, useCalculatorStore.getState().removeNodes),
];

const OFFER: SelectionOffer = {
  selected: () => useCalculatorStore.getState().selected,
  actions: selectionActions,
  alone: connect,
};

export const selectionItems = (nodeId: string, close: () => void) =>
  nodeSelectionItems(OFFER, nodeId, close);

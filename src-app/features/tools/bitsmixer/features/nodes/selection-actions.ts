/** What BitsMixer offers for the selected nodes, in the menu of each */
import i18n from 'i18next';
import {
  connectAction,
  deleteAction,
  nodeSelectionItems,
  type SelectionAction,
  type SelectionOffer,
} from '@features/node-canvas/nodes/selection-actions';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { bypassToggle } from '@shared/tools/bitsmixer/edit/bypass';
import { saveSelectionChain } from '@/bitsmixer/features/surface/save-sheet-chain';
import { collapse, collapseRefused } from '@/bitsmixer/stores/chain-actions';
import { shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { toggleBypassOf } from './bypass-toggle';

const connect = (ids: readonly string[]) =>
  connectAction(ids, useSheetStore.getState, connected => {
    useSheetStore.getState().setSelected(connected);
    selectionSettled();
  });

function selectionActions(ids: readonly string[]): SelectionAction[] {
  const readOnly = shownReadOnly()
    ? { detail: i18n.t('tools.bitsmixer.promote.readOnly') }
    : undefined;
  const refused = collapseRefused(ids);
  const cant = (hint: string | null) =>
    hint === null ? undefined : { detail: i18n.t('tools.bitsmixer.collapse.cant'), hint };
  const store = useSheetStore.getState();
  const toggle = bypassToggle(store.nodes.filter(n => ids.includes(n.id)));
  const count = toggle.ids.length;
  const bypass =
    count === 0
      ? {
          label: i18n.t('tools.bitsmixer.nodes.menu.bypass'),
          refused: {
            detail: i18n.t('tools.bitsmixer.nodes.menu.noneCanBypass'),
            hint: i18n.t('tools.bitsmixer.nodes.menu.noneCanBypassHint'),
          },
        }
      : {
          label: i18n.t(
            toggle.on
              ? 'tools.bitsmixer.nodes.menu.bypassSelected'
              : 'tools.bitsmixer.nodes.menu.turnOnSelected',
            { count }
          ),
        };
  return [
    {
      id: 'collapse',
      label: i18n.t('tools.bitsmixer.collapse.selection'),
      keys: shortcutKeys('chain.collapse'),
      refused: readOnly ?? cant(refused.collapse),
      run: () => collapse(ids),
    },
    {
      id: 'save',
      label: i18n.t('tools.bitsmixer.collapse.saveSelection'),
      refused: cant(refused.copy),
      run: () => saveSelectionChain(ids),
    },
    {
      id: 'bypass',
      label: bypass.label,
      keys: shortcutKeys('node.bypass'),
      refused: readOnly ?? bypass.refused,
      run: () => toggleBypassOf(ids),
    },
    connect(ids),
    deleteAction(ids, gone => store.removeNodes(gone), readOnly),
  ];
}

const OFFER: SelectionOffer = {
  selected: () => useSheetStore.getState().selected,
  actions: selectionActions,
  alone: connect,
};

export const selectionItems = (nodeId: string, close: () => void) =>
  nodeSelectionItems(OFFER, nodeId, close);

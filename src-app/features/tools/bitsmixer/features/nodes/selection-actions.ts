/** What BitsMixer offers for the selected nodes, in the menu of each and on their bar */
import i18n from 'i18next';
import { LuComponent, LuLibrary, LuPower, LuRedoDot } from 'react-icons/lu';
import {
  connectAction,
  copyActions,
  deleteAction,
  nodeSelectionItems,
  type SelectionAction,
} from '@features/node-canvas/nodes/selection-actions';
import { frameAction } from '@features/node-canvas/frames/canvas-frames';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { bypassToggle } from '@shared/tools/bitsmixer/edit/bypass';
import { sheetCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/copied-nodes';
import { sheetFrames } from '@/bitsmixer/features/sheets/bitsmixer-sheet/shown-sheet';
import { collapseNodes } from '@/bitsmixer/features/surface/make-chain';
import { saveSelectionChain } from '@/bitsmixer/features/surface/save-sheet-chain';
import { collapseRefused } from '@/bitsmixer/stores/chain-actions';
import { shownReadOnly } from '@/bitsmixer/stores/open-chain';
import { selectionSettled, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { toggleBypassOf } from './bypass-toggle';

const connect = (ids: readonly string[]) =>
  connectAction(ids, useSheetStore.getState, connected => {
    useSheetStore.getState().setSelected(connected);
    selectionSettled();
  });

const readOnlyNow = () =>
  shownReadOnly() ? { detail: i18n.t('tools.bitsmixer.promote.readOnly') } : undefined;

const copies = (ids: readonly string[], copied: () => void) =>
  copyActions(ids, sheetCopies, copied, readOnlyNow());

/** `copied`: *Copy* put them on the clipboard */
export function selectionActions(
  ids: readonly string[],
  copied: () => void = () => undefined
): SelectionAction[] {
  const readOnly = readOnlyNow();
  const refused = collapseRefused(ids);
  const cant = (hint: string | null) =>
    hint === null ? undefined : { detail: i18n.t('tools.bitsmixer.collapse.cant'), hint };
  const store = useSheetStore.getState();
  const toggle = bypassToggle(store.nodes.filter(n => ids.includes(n.id)));
  const count = toggle.ids.length;
  const turnsOn = count > 0 && !toggle.on;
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
            turnsOn
              ? 'tools.bitsmixer.nodes.menu.turnOnSelected'
              : 'tools.bitsmixer.nodes.menu.bypassSelected',
            { count }
          ),
        };
  return [
    {
      id: 'collapse',
      label: i18n.t('tools.bitsmixer.collapse.selection'),
      bar: {
        label: i18n.t('tools.bitsmixer.collapse.selectionShort'),
        icon: LuComponent,
        worded: true,
      },
      keys: shortcutKeys('chain.collapse'),
      refused: readOnly ?? cant(refused.collapse),
      run: () => collapseNodes(ids),
    },
    {
      id: 'save',
      label: i18n.t('tools.bitsmixer.collapse.saveSelection'),
      bar: {
        label: i18n.t('tools.bitsmixer.collapse.saveSelectionShort'),
        icon: LuLibrary,
        worded: true,
      },
      refused: cant(refused.copy),
      run: () => saveSelectionChain(ids),
    },
    {
      id: 'bypass',
      label: bypass.label,
      bar: turnsOn
        ? { label: i18n.t('tools.bitsmixer.nodes.menu.turnOn'), icon: LuPower, worded: true }
        : { label: i18n.t('tools.bitsmixer.nodes.menu.bypass'), icon: LuRedoDot, worded: true },
      keys: shortcutKeys('node.bypass'),
      refused: readOnly ?? bypass.refused,
      run: () => toggleBypassOf(ids),
    },
    connect(ids),
    frameAction(ids, sheetFrames),
    ...copies(ids, copied),
    deleteAction(ids, gone => store.removeNodes(gone), readOnly),
  ];
}

export const selectionItems = nodeSelectionItems({
  selected: () => useSheetStore.getState().selected,
  actions: selectionActions,
  alone: (ids, copied) => [connect(ids), frameAction(ids, sheetFrames), ...copies(ids, copied)],
});

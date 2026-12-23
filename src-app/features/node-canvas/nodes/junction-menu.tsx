import type { ReactElement } from 'react';
import type { TranslationKey } from '@i18n';
import { ContextMenu } from '@ui/menu';
import type { NodeSelectionItems } from './selection-actions';

export interface JunctionMenuActions {
  turn: (nodeId: string) => void;
  reset: (nodeId: string) => void;
  /** What *Copy ID* copies: the sheet's id and the node's */
  address: (nodeId: string) => string;
  /** What it offers for the selection the junction is in */
  selection: (nodeId: string, close: () => void) => NodeSelectionItems;
}

export function junctionMenuItems(
  t: (key: TranslationKey) => string,
  nodeId: string,
  actions: JunctionMenuActions,
  turnKeys: string[] | null,
  copyId: ReactElement,
  documentation: ReactElement | null,
  deleteLabel: string,
  deleteKeys: string[] | undefined,
  onDelete: () => void,
  close: () => void
) {
  const { several, block, own } = actions.selection(nodeId, close);
  return [
    ...block,
    <ContextMenu.Item
      key="turn"
      label={t('ui.junction.turn')}
      keys={turnKeys ?? undefined}
      onAction={() => {
        close();
        actions.turn(nodeId);
      }}
    />,
    <ContextMenu.Item
      key="reset"
      label={t('ui.junction.reset')}
      onAction={() => {
        close();
        actions.reset(nodeId);
      }}
    />,
    <ContextMenu.Divider key="divider" />,
    ...own,
    copyId,
    documentation,
    <ContextMenu.Item
      key="delete"
      label={deleteLabel}
      // The key deletes all that are selected
      keys={several ? undefined : deleteKeys}
      onAction={() => {
        close();
        onDelete();
      }}
    />,
  ];
}

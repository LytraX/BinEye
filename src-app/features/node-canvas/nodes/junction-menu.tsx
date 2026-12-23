import type { ReactElement } from 'react';
import type { TranslationKey } from '@i18n';
import { ContextMenu } from '@ui/menu';

export interface JunctionMenuActions {
  turn: (nodeId: string) => void;
  reset: (nodeId: string) => void;
  /** What *Copy ID* copies: the sheet's id and the node's */
  address: (nodeId: string) => string;
  /** *Select connected nodes* */
  connected: (nodeId: string, close: () => void) => ReactElement;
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
  return [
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
    actions.connected(nodeId, close),
    copyId,
    documentation,
    <ContextMenu.Item
      key="delete"
      label={deleteLabel}
      keys={deleteKeys}
      onAction={() => {
        close();
        onDelete();
      }}
    />,
  ];
}

import type { TranslationKey } from '@i18n';
import { ContextMenu } from '@ui/menu';

export interface JunctionMenuActions {
  turn: (nodeId: string) => void;
  reset: (nodeId: string) => void;
}

export function junctionMenuItems(
  t: (key: TranslationKey) => string,
  nodeId: string,
  actions: JunctionMenuActions,
  turnKeys: string[] | null,
  deleteLabel: string,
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
    <ContextMenu.Item
      key="delete"
      label={deleteLabel}
      onAction={() => {
        close();
        onDelete();
      }}
    />,
  ];
}

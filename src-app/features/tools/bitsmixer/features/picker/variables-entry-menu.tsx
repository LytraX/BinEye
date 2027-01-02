/** The menu of a group of the document's variables in the picker */
import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import type { VariableGroup } from '@shared/format/bitsmixer/variables';
import { ContextMenu } from '@ui/menu';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { editVariables } from '@/bitsmixer/features/sidebar/edit-input';
import { askDeleteGroup, askGroupName } from '@/bitsmixer/features/variables/variables-actions';

const K = 'tools.bitsmixer.nodes.variables';

export function VariablesEntryMenu({
  group,
  row,
  at,
  pinned,
  onPin,
  onClose,
}: {
  group: VariableGroup;
  /** The entry, for the name's field over it */
  row: HTMLElement | null;
  at: HTMLElement | { x: number; y: number };
  pinned: boolean;
  onPin: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const run = (act: () => void) => () => {
    onClose();
    act();
  };
  return (
    <ContextMenu
      open
      anchorEl={at instanceof HTMLElement ? at : virtualAnchor(at)}
      placement="bottom-start"
      onClose={onClose}
    >
      <ContextMenu.Item
        label={t('tools.bitsmixer.sidebar.edit')}
        onAction={run(() => editVariables('panel'))}
      />
      <ContextMenu.Item
        label={t(`${K}.renameGroup`)}
        onAction={run(() => row && askGroupName(group, row))}
      />
      <ContextMenu.Item
        label={t(`${K}.deleteGroup`)}
        onAction={run(() => void askDeleteGroup(group, row))}
      />
      <ContextMenu.Item
        label={t(pinned ? 'ui.opsSidebar.unpin' : 'ui.opsSidebar.pin')}
        keys={shortcutKeys('entry.pin')}
        onAction={run(onPin)}
      />
    </ContextMenu>
  );
}

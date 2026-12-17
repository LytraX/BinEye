import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { ContextMenu } from '@ui/menu';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { chainActions, openListed } from '@/bitsmixer/features/library/chain-menu';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { virtualAnchor } from '@ui/menu/virtual-anchor';

export function ChainEntryMenu({
  chain,
  at,
  pinned,
  onPin,
  onClose,
}: {
  chain: ListedChain;
  at: HTMLElement | { x: number; y: number };
  pinned: boolean;
  onPin: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.picker.chains';
  const anchorEl = at instanceof HTMLElement ? at : virtualAnchor(at);
  const run = (fn: () => void) => () => {
    onClose();
    fn();
  };
  return (
    <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
      <ContextMenu.Item label={t(`${K}.open`)} onAction={run(() => openListed(chain))} />
      {chainActions(asTr(t), { place: 'picker', chain }).map(({ key, run: action, ...item }) => (
        <ContextMenu.Item key={key} {...item} onAction={run(action)} />
      ))}
      <ContextMenu.Item
        label={t(pinned ? 'ui.opsSidebar.unpin' : 'ui.opsSidebar.pin')}
        keys={shortcutKeys('entry.pin')}
        onAction={run(onPin)}
      />
    </ContextMenu>
  );
}

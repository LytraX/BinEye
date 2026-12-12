import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { chainActions, openListed } from '@/bitsmixer/features/library/chain-menu';
import { asTr } from '@/bitsmixer/utils/tr';

/** A point the menu opens at (Popper takes a virtual element) */
function virtualAt(at: { x: number; y: number }) {
  return {
    getBoundingClientRect: () =>
      ({
        x: at.x,
        y: at.y,
        left: at.x,
        top: at.y,
        right: at.x,
        bottom: at.y,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      }) as DOMRect,
  };
}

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
  const anchorEl = at instanceof HTMLElement ? at : (virtualAt(at) as unknown as HTMLElement);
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
        label={t(pinned ? 'tools.bitsmixer.picker.unpin' : 'tools.bitsmixer.picker.pin')}
        keys={['P']}
        onAction={run(onPin)}
      />
    </ContextMenu>
  );
}

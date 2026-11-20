/**
 * The copy menu of a Tree monitor's row and of a pin (task 120 fix 1): the app's `ContextMenu`
 * (as the node statuses use it), opened where the right-click was. Copy value, Copy as JSON, Copy
 * key (when the item is an object's member), Copy path.
 */
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import type { CopyWhat } from './copy';

export interface CopyMenuAt {
  x: number;
  y: number;
}

/** A point the menu opens at (Popper takes a virtual element) */
function virtualAt(at: CopyMenuAt) {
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

export function CopyMenu({
  at,
  hasKey,
  onPick,
  onClose,
}: {
  at: CopyMenuAt | null;
  hasKey: boolean;
  onPick: (what: CopyWhat) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  if (!at) return null;
  const item = (what: CopyWhat, disabled = false) => (
    <ContextMenu.Item
      label={t(`tools.bitsmixer.nodes.tree.copy.${what}`)}
      disabled={disabled}
      onAction={() => onPick(what)}
    />
  );
  return (
    <ContextMenu
      open
      anchorEl={virtualAt(at) as unknown as HTMLElement}
      placement="bottom-start"
      onClose={onClose}
    >
      {item('value')}
      {item('json')}
      {item('key', !hasKey)}
      <ContextMenu.Divider />
      {item('path')}
    </ContextMenu>
  );
}

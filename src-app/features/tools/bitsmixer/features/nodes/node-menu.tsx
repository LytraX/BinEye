/**
 * An op node's menu (task 122): its header's More button, or a right-click on its header. The
 * app's `ContextMenu`, as the Tree view's copy menu opens it. For now one item, *Bypass* or *Turn
 * on* (bitsmixer-nodes.md 2.10), greyed with the reason when the op can't be bypassed; on a node of
 * a selection of several, it toggles the selection.
 */
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { bypassReason, specOf } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { bypassToggle, canBypass } from '@/bitsmixer/stores/bypass';
import { BYPASS_KEYS, toggleBypassOf } from './bypass-toggle';

export interface NodeMenuAt {
  /** The More button, or a point (a right-click) */
  anchor: HTMLElement | { x: number; y: number };
}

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

export function NodeMenu({
  nodeId,
  at,
  onClose,
}: {
  nodeId: string;
  at: NodeMenuAt | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const node = useSheetStore(s => s.nodes.find(n => n.id === nodeId));
  const selected = useSheetStore(s => s.selected);
  if (!at || node?.kind !== 'op') return null;
  const anchorEl =
    at.anchor instanceof HTMLElement ? at.anchor : (virtualAt(at.anchor) as unknown as HTMLElement);

  // A node of a selection of several: the item is the selection's
  const many = selected.length > 1 && selected.includes(nodeId);
  const spec = specOf(node.op);
  let item: { label: string; disabled: boolean; detail?: string };
  if (many) {
    const nodes = useSheetStore.getState().nodes.filter(n => selected.includes(n.id));
    const toggle = bypassToggle(nodes);
    item = {
      label: t(
        toggle.on
          ? 'tools.bitsmixer.nodes.menu.bypassSelected'
          : 'tools.bitsmixer.nodes.menu.turnOnSelected',
        { count: toggle.ids.length }
      ),
      disabled: toggle.ids.length === 0,
    };
  } else if (node.bypass) {
    item = { label: t('tools.bitsmixer.nodes.menu.turnOn'), disabled: false };
  } else {
    const reason = spec && !canBypass(node) ? bypassReason(spec) : null;
    item = {
      label: t('tools.bitsmixer.nodes.menu.bypass'),
      disabled: reason !== null,
      ...(reason !== null ? { detail: reason } : {}),
    };
  }

  return (
    <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
      <ContextMenu.Item
        label={item.label}
        disabled={item.disabled}
        {...(item.detail !== undefined ? { detail: item.detail } : { keys: BYPASS_KEYS })}
        onAction={() => {
          toggleBypassOf(many ? selected : [nodeId]);
          onClose();
        }}
      />
    </ContextMenu>
  );
}

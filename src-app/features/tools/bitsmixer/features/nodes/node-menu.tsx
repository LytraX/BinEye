/**
 * An op node's menu (task 122): its header's More button, or a right-click on its header. The
 * app's `ContextMenu`, as the Tree view's copy menu opens it. Its items:
 * - *Bypass* or *Turn on* (bitsmixer-nodes.md 2.10), greyed with the reason when the op can't be
 *   bypassed; on a node of a selection of several, it toggles the selection;
 * - *Repeat…* (task 123): repeat on, and its popover by the node (repeat-popover.tsx); greyed with
 *   the reason when the op can't repeat. On a selection, the nodes that can repeat get it, and a
 *   quiet notice counts the others. No shortcut: the popover's choices need it open anyway.
 */
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { bypassReason, repeatReason, specOf } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { bypassToggle, canBypass } from '@/bitsmixer/stores/bypass';
import { canRepeat, repeatApply } from '@/bitsmixer/stores/repeat';
import { BYPASS_KEYS, toggleBypassOf, useBypassNotice } from './bypass-toggle';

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
  onRepeat,
}: {
  nodeId: string;
  at: NodeMenuAt | null;
  onClose: () => void;
  /** Repeat was turned on for these nodes: open its popover by this node */
  onRepeat?: (ids: string[]) => void;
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

  // Repeat (task 123): the selection's that can, or this node, with the reason when it can't
  let repeat: { label: string; disabled: boolean; detail?: string; ids: string[]; skipped: number };
  if (many) {
    const nodes = useSheetStore.getState().nodes.filter(n => selected.includes(n.id));
    const apply = repeatApply(nodes, true);
    repeat = {
      label: t('tools.bitsmixer.nodes.menu.repeatSelected', { count: apply.ids.length }),
      disabled: apply.ids.length === 0,
      ids: apply.ids,
      skipped: apply.skipped,
    };
  } else {
    const reason = spec && !canRepeat(node) ? repeatReason(spec) : null;
    repeat = {
      label: t('tools.bitsmixer.nodes.menu.repeat'),
      disabled: reason !== null,
      ...(reason !== null ? { detail: reason } : {}),
      ids: reason === null ? [nodeId] : [],
      skipped: 0,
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
      <ContextMenu.Item
        label={repeat.label}
        disabled={repeat.disabled}
        {...(repeat.detail !== undefined ? { detail: repeat.detail } : {})}
        onAction={() => {
          // On with the defaults; a node that repeats already keeps its mode
          useSheetStore.getState().setRepeat(repeat.ids, {});
          if (repeat.skipped > 0) useBypassNotice.getState().show(repeat.skipped, 'repeat');
          onClose();
          onRepeat?.(repeat.ids);
        }}
      />
    </ContextMenu>
  );
}

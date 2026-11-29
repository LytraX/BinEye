/**
 * An op node's menu: its header's More button, or a right-click on its header. The
 * app's `ContextMenu`, as the Tree view's copy menu opens it. Its items:
 * - *Bypass* or *Turn on* (bitsmixer-nodes.md 2.10), greyed with the reason when the op can't be
 *   bypassed; on a node of a selection of several, it toggles the selection;
 * - *Repeat…*: its popover by the node (repeat-popover.tsx), a draft that changes
 *   nothing until its *Repeat* or *Apply*; greyed with the reason when the op can't repeat.
 *   On a selection, the draft goes to the nodes that can repeat, and a quiet notice counts the
 *   others. No shortcut: the popover's choices need it open anyway.
 * - *Reset expression* on a Query node: back to its default, the root of the record
 *   wired in; greyed while it's there.
 * - *Collapse selection into a chain* (Ctrl+G) on a node of a selection of several, and *Expand* on
 *   a chain's instance (bitsmixer-chains.md 1.6).
 */
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { bypassReason, repeatReason, specOf } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { bypassToggle, canBypass } from '@/bitsmixer/stores/bypass';
import { canRepeat, repeatApply } from '@/bitsmixer/stores/repeat';
import { QUERY_OP } from '@/bitsmixer/features/query/use-query-count';
import { resetQuery } from '@/bitsmixer/features/query/query-field';
import { BYPASS_KEYS, toggleBypassOf } from './bypass-toggle';
import { openAlone, openInstance } from '@/bitsmixer/stores/open-chain';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { collapse, expand } from '@/bitsmixer/stores/chain-actions';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';

/** Collapse's keys: the selection's shortcut */
export const COLLAPSE_KEYS = ['Ctrl', 'G'];

export function isCollapseKey(e: KeyboardEvent): boolean {
  return e.code === 'KeyG' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
}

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
  /** *Repeat…* for these nodes (and that many skipped): open its popover by this node */
  onRepeat?: (ids: string[], skipped: number) => void;
}) {
  const { t } = useTranslation();
  const node = useSheetStore(s => s.nodes.find(n => n.id === nodeId));
  const selected = useSheetStore(s => s.selected);
  if (!at || !node) return null;
  const anchorEl =
    at.anchor instanceof HTMLElement ? at.anchor : (virtualAt(at.anchor) as unknown as HTMLElement);

  // A Chain input or output: its port's name, renamed in place (F2 too)
  if (node.kind === 'chainInput' || node.kind === 'chainOutput') {
    return (
      <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
        <ContextMenu.Item
          label={t('tools.bitsmixer.chainEdit.port.rename')}
          keys={['F2']}
          onAction={() => {
            onClose();
            requestRename(nodeId);
          }}
        />
      </ContextMenu>
    );
  }
  if (node.kind !== 'op' && node.kind !== 'chain') return null;

  // A node of a selection of several: the selection into one chain
  const several = selected.length > 1 && selected.includes(nodeId);
  const collapseItem = several ? (
    <ContextMenu.Item
      label={t('tools.bitsmixer.collapse.selection')}
      keys={COLLAPSE_KEYS}
      onAction={() => {
        onClose();
        collapse(selected);
      }}
    />
  ) : null;

  if (node.kind === 'chain') {
    const detail = t('tools.bitsmixer.nodes.menu.chainNextBuild');
    return (
      <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
        <ContextMenu.Item
          label={t('tools.bitsmixer.chainEdit.open')}
          keys={['Enter']}
          onAction={() => {
            onClose();
            openInstance(nodeId);
          }}
        />
        <ContextMenu.Item
          label={t('tools.bitsmixer.chainEdit.openAlone')}
          detail={t('tools.bitsmixer.chainEdit.openAloneDetail')}
          onAction={() => {
            onClose();
            openAlone({ id: node.definition.id, hash: node.definition.hash });
          }}
        />
        <ContextMenu.Item
          label={t('tools.bitsmixer.collapse.rename')}
          keys={['F2']}
          disabled={isBuiltInChainId(node.definition.id)}
          {...(isBuiltInChainId(node.definition.id)
            ? { detail: t('tools.bitsmixer.chainEdit.builtIn') }
            : {})}
          onAction={() => {
            onClose();
            requestRename(nodeId);
          }}
        />
        <ContextMenu.Item
          label={t('tools.bitsmixer.collapse.expand')}
          detail={t('tools.bitsmixer.collapse.expandHint')}
          onAction={() => {
            onClose();
            expand(nodeId);
          }}
        />
        {collapseItem}
        <ContextMenu.Divider />
        <ContextMenu.Item label={t('tools.bitsmixer.nodes.menu.bypass')} disabled detail={detail} />
        <ContextMenu.Item label={t('tools.bitsmixer.nodes.menu.repeat')} disabled detail={detail} />
      </ContextMenu>
    );
  }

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

  // Repeat: the selection's that can, or this node, with the reason when it can't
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
          // The popover only: nothing changes until its Repeat or Apply
          onClose();
          onRepeat?.(repeat.ids, repeat.skipped);
        }}
      />
      {several && <ContextMenu.Divider />}
      {collapseItem}
      {/* No fragment: the menu gives each of its children its context */}
      {node.op === QUERY_OP && !many && <ContextMenu.Divider />}
      {node.op === QUERY_OP && !many && (
        <ContextMenu.Item
          label={t('tools.bitsmixer.nodes.menu.resetQuery')}
          disabled={(node.params.expression ?? '') === ''}
          onAction={() => {
            resetQuery(nodeId);
            onClose();
          }}
        />
      )}
    </ContextMenu>
  );
}

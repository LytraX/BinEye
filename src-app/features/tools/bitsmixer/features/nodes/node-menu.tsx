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
 * - On a chain's instance, its mark's actions by its case against its source (5.2): *Review
 *   update…*, *Push to library*, *Keep it here*, *Revert*, *Add to library* (never for a built-in
 *   chain), *Use a copy here*; and *Export…*, its version as a document (2.7).
 * A monitor's menu has *Open in a window* (*Show in the window* while it's open), where the host has
 * the sidebar's window; and *Save the data as a file…*: the value wired into it, greyed with the
 * reason when there's no value or it failed (save-monitor.ts).
 */
import { useTranslation } from 'react-i18next';
import { ContextMenu } from '@ui/menu';
import { bypassReason, repeatReason, specOf } from '@/bitsmixer/engine/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { bypassToggle, canBypass, isBypassed } from '@/bitsmixer/stores/bypass';
import { canRepeat, repeatApply } from '@/bitsmixer/stores/repeat';
import { QUERY_OP } from '@/bitsmixer/features/query/use-query-count';
import { resetQuery } from '@/bitsmixer/features/query/query-field';
import { BYPASS_KEYS, toggleBypassOf } from './bypass-toggle';
import { openAlone, openInstance } from '@/bitsmixer/stores/open-chain';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { collapse, expand } from '@/bitsmixer/stores/chain-actions';
import { shownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useLineage } from '@/bitsmixer/stores/library-store';
import { chainActions } from '@/bitsmixer/features/library/chain-menu';
import { asTr } from '@/bitsmixer/utils/tr';
import { saveMonitorDataFromMenu } from '@/bitsmixer/features/save/save-monitor';
import { sharedListItem, sharedListKey } from '@/bitsmixer/features/lists/list-stepper';
import { useMonitorSaveBlocked } from '@/bitsmixer/features/save/monitor-save-button';
import { showInSidebar } from '@/bitsmixer/features/sidebar/sidebar';
import { hasSidebarWindow, openSidebarWindow } from '@/bitsmixer/features/sidebar/sidebar-window';
import { useInWindowLabel } from '@/bitsmixer/features/sidebar/sidebar-window-state';
import { isMonitorNode } from './node-look';
import type { ChainNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isHTMLElement } from '@ui/owner-window';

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

interface MenuAction {
  label: string;
  disabled: boolean;
  detail?: string;
  hint?: string;
}

export interface ImageCopyActions {
  reason: string | null;
  copy: (control?: HTMLElement) => void;
  copyText?: { reason: string | null; run: (control: HTMLElement | null) => void };
}

export interface SaveDestinationActions {
  choice: 'new' | 'another' | null;
  reason?: string;
  choose: () => void;
  forget?: () => void;
}

/** `useTranslation`'s typed `t`: a key that isn't in the texts fails the typecheck */
type T = ReturnType<typeof useTranslation>['t'];

function refusal(
  t: T,
  node: ChainNode | OpNode,
  allowed: boolean,
  reason: typeof bypassReason
): Pick<MenuAction, 'detail' | 'hint'> {
  if (allowed) return {};
  if (node.kind === 'chain') {
    return {
      detail: t('tools.bitsmixer.nodes.menu.chainNoPairShort'),
      hint: t('tools.bitsmixer.nodes.menu.chainNoPair'),
    };
  }
  const spec = specOf(node.op);
  if (!spec) {
    return {
      detail: t('tools.bitsmixer.nodes.menu.unknownOpShort'),
      hint: t('tools.bitsmixer.nodes.menu.unknownOpHint', { op: node.op }),
    };
  }
  return { detail: reason(spec, true) ?? undefined, hint: reason(spec) ?? undefined };
}

export function NodeMenu({
  nodeId,
  at,
  onClose,
  onRepeat,
  imageCopy,
  saveDestination,
}: {
  nodeId: string;
  at: NodeMenuAt | null;
  onClose: () => void;
  /** *Repeat…* for these nodes (and that many skipped): open its popover by this node */
  onRepeat?: (ids: string[], skipped: number) => void;
  imageCopy?: ImageCopyActions;
  saveDestination?: SaveDestinationActions;
}) {
  const { t } = useTranslation();
  const node = useSheetStore(s => s.nodes.find(n => n.id === nodeId));
  const blocked = useMonitorSaveBlocked(nodeId);
  const selected = useSheetStore(s => s.selected);
  const lineage = useLineage(node?.kind === 'chain' ? node.definition : undefined);
  const readOnly = useOpenChain(shownReadOnly);
  const windowLabel = useInWindowLabel();
  if (!at || !node) return null;
  const anchorEl = isHTMLElement(at.anchor)
    ? at.anchor
    : (virtualAt(at.anchor) as unknown as HTMLElement);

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
  if (node.kind === 'monitor.save' && saveDestination) {
    const { choice, reason, choose, forget } = saveDestination;
    return (
      <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
        {choice && (
          <ContextMenu.Item
            label={t(
              choice === 'another'
                ? 'tools.bitsmixer.nodes.save.chooseAnother'
                : 'tools.bitsmixer.nodes.save.choose'
            )}
            disabled={!!reason}
            hint={reason}
            onAction={() => {
              onClose();
              choose();
            }}
          />
        )}
        {forget && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.nodes.save.forget')}
            disabled={!!reason}
            hint={reason}
            onAction={() => {
              onClose();
              forget();
            }}
          />
        )}
        <ContextMenu.Item
          label={t('tools.bitsmixer.nodes.save.rename')}
          keys={['F2']}
          onAction={() => {
            onClose();
            requestRename(nodeId);
          }}
        />
      </ContextMenu>
    );
  }
  // A monitor: its value saved as a file, greyed with the reason when there's none
  if (isMonitorNode(node) && node.kind !== 'monitor.save') {
    // A view on a list saves the item it shows (its node and its sidebar tab show the same one)
    const item = sharedListItem(sharedListKey(nodeId));
    const saveBlocked = blocked ?? (item === null ? 'noItem' : null);
    return (
      <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
        {node.kind === 'monitor.report' && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.sidebar.show')}
            onAction={() => {
              onClose();
              showInSidebar(nodeId);
            }}
          />
        )}
        {hasSidebarWindow && (
          <ContextMenu.Item
            label={windowLabel}
            onAction={() => {
              // In the click itself: a browser opens a window only there
              openSidebarWindow(nodeId);
              onClose();
            }}
          />
        )}
        <ContextMenu.Item
          label={t('tools.bitsmixer.sources.actions.saveDataAs')}
          disabled={saveBlocked !== null}
          {...(saveBlocked !== null
            ? {
                detail: t(`tools.bitsmixer.nodes.menu.save.${saveBlocked}`),
                hint: t(`tools.bitsmixer.nodes.menu.save.${saveBlocked}Hint`),
              }
            : {})}
          onAction={() => {
            onClose();
            if (item) saveMonitorDataFromMenu(nodeId, undefined, item);
            else saveMonitorDataFromMenu(nodeId);
          }}
        />
        {imageCopy && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.nodes.image.copy')}
            disabled={imageCopy.reason !== null}
            hint={imageCopy.reason ?? undefined}
            onAction={() => {
              onClose();
              imageCopy.copy(isHTMLElement(at.anchor) ? at.anchor : undefined);
            }}
          />
        )}
        {imageCopy?.copyText && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.nodes.image.copyText')}
            disabled={imageCopy.copyText.reason !== null}
            detail={imageCopy.copyText.reason ?? undefined}
            onAction={() => {
              onClose();
              imageCopy.copyText?.run(isHTMLElement(at.anchor) ? at.anchor : null);
            }}
          />
        )}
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

  // A node of a selection of several: the item is the selection's
  let item: MenuAction;
  if (several) {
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
      ...(toggle.ids.length === 0 && {
        detail: t('tools.bitsmixer.nodes.menu.noneCanBypass'),
        hint: t('tools.bitsmixer.nodes.menu.noneCanBypassHint'),
      }),
    };
  } else if (isBypassed(node)) {
    item = { label: t('tools.bitsmixer.nodes.menu.turnOn'), disabled: false };
  } else {
    const allowed = canBypass(node);
    item = {
      label: t('tools.bitsmixer.nodes.menu.bypass'),
      disabled: !allowed,
      ...refusal(t, node, allowed, bypassReason),
    };
  }

  // Repeat: the selection's that can, or this node, with the reason when it can't
  let repeat: MenuAction & { ids: string[]; skipped: number };
  if (several) {
    const nodes = useSheetStore.getState().nodes.filter(n => selected.includes(n.id));
    const apply = repeatApply(nodes, true);
    repeat = {
      label: t('tools.bitsmixer.nodes.menu.repeatSelected', { count: apply.ids.length }),
      disabled: apply.ids.length === 0,
      ...(apply.ids.length === 0 && {
        detail: t('tools.bitsmixer.nodes.menu.noneCanRepeat'),
        hint: t('tools.bitsmixer.nodes.menu.noneCanRepeatHint'),
      }),
      ids: apply.ids,
      skipped: apply.skipped,
    };
  } else {
    const allowed = canRepeat(node);
    repeat = {
      label: t('tools.bitsmixer.nodes.menu.repeat'),
      disabled: !allowed,
      ...refusal(t, node, allowed, repeatReason),
      ids: allowed ? [nodeId] : [],
      skipped: 0,
    };
  }

  const bypassItem = (
    <ContextMenu.Item
      label={item.label}
      disabled={item.disabled}
      hint={item.hint}
      {...(item.detail !== undefined ? { detail: item.detail } : { keys: BYPASS_KEYS })}
      onAction={() => {
        toggleBypassOf(several ? selected : [nodeId]);
        onClose();
      }}
    />
  );
  const repeatItem = (
    <ContextMenu.Item
      label={repeat.label}
      disabled={repeat.disabled}
      hint={repeat.hint}
      {...(repeat.detail !== undefined ? { detail: repeat.detail } : {})}
      onAction={() => {
        // The popover only: nothing changes until its Repeat or Apply
        onClose();
        onRepeat?.(repeat.ids, repeat.skipped);
      }}
    />
  );

  if (node.kind === 'chain') {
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
          label={t('tools.bitsmixer.collapse.expand')}
          detail={t('tools.bitsmixer.collapse.expandHint')}
          onAction={() => {
            onClose();
            expand(nodeId);
          }}
        />
        {collapseItem}
        <ContextMenu.Divider />
        {chainActions(asTr(t), {
          place: 'instance',
          version: node.definition,
          nodeId,
          lineage,
          readOnly,
        }).map(({ key, run, ...item }) => (
          <ContextMenu.Item
            key={key}
            {...item}
            onAction={() => {
              onClose();
              run();
            }}
          />
        ))}
        <ContextMenu.Divider />
        {bypassItem}
        {repeatItem}
      </ContextMenu>
    );
  }

  return (
    <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
      {bypassItem}
      {repeatItem}
      {several && <ContextMenu.Divider />}
      {collapseItem}
      {/* No fragment: the menu gives each of its children its context */}
      {node.op === QUERY_OP && !several && <ContextMenu.Divider />}
      {node.op === QUERY_OP && !several && (
        <ContextMenu.Item
          label={t('tools.bitsmixer.nodes.menu.resetQuery')}
          disabled={(node.params.expression ?? '') === ''}
          detail={!node.params.expression ? t('tools.bitsmixer.nodes.menu.emptyQuery') : undefined}
          hint={
            !node.params.expression ? t('tools.bitsmixer.nodes.menu.emptyQueryHint') : undefined
          }
          onAction={() => {
            resetQuery(nodeId);
            onClose();
          }}
        />
      )}
    </ContextMenu>
  );
}

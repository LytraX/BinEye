/**
 * An op node's menu: its header's More button, or a right-click on its header. The
 * app's `ContextMenu`, as the Tree view's copy menu opens it. Its items:
 * - *Bypass* or *Turn on* (bitsmixer-nodes.md 2.10), greyed with the reason when the op can't be
 *   bypassed;
 * - *Repeat…*: its popover by the node (repeat-popover.tsx), a draft that changes
 *   nothing until its *Repeat* or *Apply*; greyed with the reason when the op can't repeat.
 *   On a selection, the draft goes to the nodes that can repeat, and a quiet notice counts the
 *   others. No shortcut: the popover's choices need it open anyway.
 * - *Reset expression* on a Query node: back to its default, the root of the record
 *   wired in; greyed while it's there.
 * - *Turn into Draw SVG* on a Decode image that drew an SVG.
 * - *Expand* on a chain's instance (bitsmixer-chains.md 1.6).
 * - On a chain's instance, its mark's actions by its case against its source (5.2): *Review
 *   update…*, *Push to library*, *Keep it here*, *Revert*, *Add to library* (never for a built-in
 *   chain), *Use a copy here*; and *Export…*, its version as a document (2.7).
 * A monitor's menu has *Open in a window* (*Show in the window* while it's open), where the host has
 * the sidebar's window; and *Save the data as a file…*: the value wired into it, greyed with the
 * reason when there's no value or it failed (save-monitor.ts).
 *
 * An Input's and a List's has *Edit in sidebar*, and *Edit in window* where the host has it, but in a
 * built-in chain's definition.
 *
 * On a node of a selection of several, every kind's menu begins with what is offered for all of them
 * (selection-actions.ts), and a node's own *Bypass* gives its place to theirs.
 *
 * Every node's menu ends with *Select connected nodes* (a node alone), *Copy ID* and *Documentation*,
 * with *Rename…* where the node has a name that can be changed (not in a built-in chain's
 * definition). A chain has no page of its own.
 */
import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { ContextMenu } from '@ui/menu';
import { hasSidebarWindow } from '@features/node-canvas/monitor-sidebar/sidebar-window';
import { useSidebarWindowItem } from '@features/node-canvas/monitor-sidebar/sidebar-window-controls';
import { bypassReason, repeatReason, specOf } from '@shared/tools/bitsmixer/ops';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { canBypass, isBypassed } from '@shared/tools/bitsmixer/edit/bypass';
import { canRepeat, repeatApply } from '@shared/tools/bitsmixer/edit/repeat';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { resetQuery } from '@/bitsmixer/features/query/query-field';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import { toggleBypassOf } from './bypass-toggle';
import { openAlone, openInstance } from '@/bitsmixer/stores/open-chain';
import { requestRename } from '@/bitsmixer/stores/rename-request';
import { nodeAddress } from '@/bitsmixer/stores/node-name';
import { canRename } from '@shared/tools/bitsmixer/edit/node-name';
import { useCopyIdItem } from '@features/node-canvas/nodes/copy-id-item';
import { documentationItem } from '@features/node-canvas/nodes/documentation-item';
import { expand } from '@/bitsmixer/stores/chain-actions';
import { useShownReadOnly } from '@/bitsmixer/stores/open-chain';
import { useLineage } from '@/bitsmixer/stores/library-store';
import { chainActions } from '@/bitsmixer/features/library/chain-menu';
import { asTr } from '@shared/tools/bitsmixer/tr';
import { saveMonitorDataFromMenu } from '@/bitsmixer/features/save/save-monitor';
import { sharedListItem, sharedListKey } from '@/bitsmixer/features/lists/list-stepper';
import { useMonitorSaveBlocked } from '@/bitsmixer/features/save/monitor-save-button';
import { editInSidebar, editInWindow } from '@/bitsmixer/features/sidebar/edit-input';
import { isSidebarInput, showInSidebar } from '@/bitsmixer/features/sidebar/sidebar';
import { sidebarWindow } from '@/bitsmixer/features/sidebar/sidebar-window';
import { isMonitorNode } from './node-look';
import { nodePage } from './node-page';
import { selectionItems } from './selection-actions';
import type { ChainNode, OpNode } from '@shared/tools/bitsmixer/projection/sheet';
import { isHTMLElement } from '@ui/owner-window';

export interface NodeMenuAt {
  /** The More button, or a point (a right-click) */
  anchor: HTMLElement | { x: number; y: number };
}

export interface NodeMenuItem {
  label: string;
  onAction: () => void;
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
  folder?: boolean;
  reason?: string;
  choose: () => void;
  forget?: () => void;
}

const NONE: string[] = [];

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
  ownItems = [],
}: {
  nodeId: string;
  at: NodeMenuAt | null;
  /** What only this node does (the Tree builder's paste, Decode image's *Turn into Draw SVG*) */
  ownItems?: readonly NodeMenuItem[];
  onClose: () => void;
  /** *Repeat…* for these nodes (and that many skipped): open its popover by this node */
  onRepeat?: (ids: string[], skipped: number) => void;
  imageCopy?: ImageCopyActions;
  saveDestination?: SaveDestinationActions;
}) {
  const { t } = useTranslation();
  const node = useSheetStore(s => s.nodes.find(n => n.id === nodeId));
  const blocked = useMonitorSaveBlocked(nodeId);
  // Closed, it isn't drawn again by a click elsewhere
  const selected = useSheetStore(s => (at ? s.selected : NONE));
  const lineage = useLineage(node?.kind === 'chain' ? node.definition : undefined);
  const readOnly = useShownReadOnly();
  const windowItem = useSidebarWindowItem(sidebarWindow);
  const copyId = useCopyIdItem(nodeId, () => nodeAddress(nodeId), onClose);
  if (!at || !node) return null;
  const anchorEl = isHTMLElement(at.anchor) ? at.anchor : virtualAnchor(at.anchor);

  const { several, block, own } = selectionItems(nodeId, onClose);

  const identity = [
    ...own,
    ...(canRename(node) && !readOnly
      ? [
          <ContextMenu.Item
            key="rename"
            label={t('ui.names.rename')}
            keys={shortcutKeys('node.rename')}
            onAction={() => {
              onClose();
              requestRename(nodeId);
            }}
          />,
        ]
      : []),
    copyId,
    documentationItem(nodePage(node), onClose),
  ];
  if (node.kind === 'monitor.save' && saveDestination) {
    const { choice, reason, choose, forget, folder } = saveDestination;
    return (
      <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
        {block}
        {choice && (
          <ContextMenu.Item
            label={t(
              folder
                ? choice === 'another'
                  ? 'tools.bitsmixer.nodes.save.folder.chooseAnother'
                  : 'tools.bitsmixer.nodes.save.folder.choose'
                : choice === 'another'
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
            label={t(
              folder
                ? 'tools.bitsmixer.nodes.save.folder.forget'
                : 'tools.bitsmixer.nodes.save.forget'
            )}
            disabled={!!reason}
            hint={reason}
            onAction={() => {
              onClose();
              forget();
            }}
          />
        )}
        <ContextMenu.Divider show={!!choice || !!forget} />
        {identity}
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
        {block}
        {node.kind === 'monitor.report' && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.sidebar.show')}
            onAction={() => {
              onClose();
              showInSidebar(nodeId);
            }}
          />
        )}
        {windowItem(nodeId, onClose)}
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
        <ContextMenu.Divider />
        {identity}
      </ContextMenu>
    );
  }
  if (node.kind !== 'op' && node.kind !== 'chain') {
    const edits = isSidebarInput(node) && !readOnly;
    return (
      <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
        {block}
        {ownItems.map(({ label, onAction }) => (
          <ContextMenu.Item
            key={label}
            label={label}
            onAction={() => {
              onClose();
              onAction();
            }}
          />
        ))}
        {edits && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.sidebar.edit')}
            onAction={() => {
              onClose();
              editInSidebar(nodeId);
            }}
          />
        )}
        {edits && hasSidebarWindow && (
          <ContextMenu.Item
            label={t('tools.bitsmixer.sidebar.editInWindow')}
            onAction={() => {
              onClose();
              // In the click itself: a browser opens a window only there
              editInWindow(nodeId);
            }}
          />
        )}
        <ContextMenu.Divider show={ownItems.length > 0 || edits} />
        {identity}
      </ContextMenu>
    );
  }

  let item: MenuAction;
  if (isBypassed(node)) {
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

  const bypassItem = !several && (
    <ContextMenu.Item
      label={item.label}
      disabled={item.disabled}
      hint={item.hint}
      {...(item.detail !== undefined
        ? { detail: item.detail }
        : { keys: shortcutKeys('node.bypass') })}
      onAction={() => {
        toggleBypassOf([nodeId]);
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
        {block}
        <ContextMenu.Item
          label={t('tools.bitsmixer.chainEdit.open')}
          keys={shortcutKeys('chain.open')}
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
        <ContextMenu.Divider />
        {identity}
      </ContextMenu>
    );
  }

  return (
    <ContextMenu open anchorEl={anchorEl} placement="bottom-start" onClose={onClose}>
      {block}
      {bypassItem}
      {repeatItem}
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
      {!several && ownItems.length > 0 && <ContextMenu.Divider />}
      {!several &&
        ownItems.map(({ label, onAction }) => (
          <ContextMenu.Item
            key={label}
            label={label}
            onAction={() => {
              onClose();
              onAction();
            }}
          />
        ))}
      <ContextMenu.Divider />
      {identity}
    </ContextMenu>
  );
}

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
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { presentationDiffers, type Lineage } from '@shared/tools/bitsmixer/chain-lineage';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { shownReadOnly, useOpenChain } from '@/bitsmixer/stores/open-chain';
import { useLibraryStore, useLineage } from '@/bitsmixer/stores/library-store';
import {
  addToLibrary,
  allowedActions,
  copyInstance,
  keepHere,
  openUpdateDialog,
  pushToLibrary,
} from '@/bitsmixer/features/library/library-actions';
import { exportChains } from '@/bitsmixer/features/library/chain-files';
import { versionOf, useChainsStore } from '@/bitsmixer/stores/chains';
import { builtInVersions, nestedVersions } from '@/bitsmixer/stores/builtin-versions';

/** *Export…* on an instance: its version, from the document, with the versions it holds */
function exportInstance(definition: ChainDoc): void {
  const version = versionOf(definition) ?? definition;
  const pool = [...useChainsStore.getState().versions, ...builtInVersions().values()];
  void exportChains([version], nestedVersions(version, pool));
}

/** An instance's library actions in its menu, by its lineage's case */
export function libraryItems(
  t: (key: string) => string,
  nodeId: string,
  lineage: Lineage | null,
  version: ChainDoc
): { key: string; label: string; run: () => void }[] {
  if (!lineage) return [];
  const K = 'tools.bitsmixer.library.action';
  const source = lineage.origin === 'builtIn' ? 'builtIn' : 'library';
  const review = (label: string) => ({
    key: 'review',
    label: t(`${K}.${label}`),
    run: () => void openUpdateDialog(nodeId, 'update'),
  });
  const revert = {
    key: 'revert',
    label: t(`${K}.revert.${source}`),
    run: () => void openUpdateDialog(nodeId, 'revert'),
  };
  const add = (label: 'add' | 'push') => ({
    key: label,
    label: t(`${K}.${label}`),
    run: () => void (label === 'push' ? pushToLibrary(nodeId) : addToLibrary(nodeId)),
  });
  switch (lineage.case) {
    case 'newerAtSource':
      return [review('reviewUpdate')];
    case 'bothChanged':
      return lineage.origin === 'builtIn' ? [review('review')] : [review('review'), add('add')];
    case 'changedHere':
      return lineage.origin === 'builtIn'
        ? [{ key: 'copy', label: t(`${K}.useCopy`), run: () => copyInstance(nodeId) }, revert]
        : [
            add('push'),
            { key: 'keep', label: t(`${K}.keep`), run: () => keepHere(nodeId) },
            revert,
          ];
    case 'kept':
      return [add('push'), revert];
    case 'notInLibrary':
      return [add('add')];
    case 'same':
      // The same version with other names, layout or card: those go to the library (8.11)
      return lineage.origin === 'library' &&
        lineage.source &&
        presentationDiffers(version, lineage.source)
        ? [add('push')]
        : [];
    case 'unknown':
      // The library can't be read: *Add to library* is still offered, and says why it can't write
      return lineage.origin !== 'builtIn' && useLibraryStore.getState().failed !== null
        ? [add('add')]
        : [];
    default:
      return [];
  }
}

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
  const lineage = useLineage(node?.kind === 'chain' ? node.definition : undefined);
  const readOnly = useOpenChain(shownReadOnly);
  const library =
    node?.kind === 'chain'
      ? allowedActions(libraryItems(t, nodeId, lineage, node.definition), readOnly)
      : [];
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
    // Bypass and Repeat need the definition's pair (its properties' Main input and Main output,
    // or its one input and one output of one type): greyed with the reason without one
    const noPair = canBypass(node) ? null : t('tools.bitsmixer.nodes.menu.chainNoPair');
    const bypassed = isBypassed(node);
    const bypassOff = noPair !== null && !bypassed;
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
        {library.length > 0 && <ContextMenu.Divider />}
        {library.map(item => (
          <ContextMenu.Item
            key={item.key}
            label={item.label}
            onAction={() => {
              onClose();
              item.run();
            }}
          />
        ))}
        <ContextMenu.Item
          label={t('tools.bitsmixer.picker.chains.export')}
          onAction={() => {
            onClose();
            exportInstance(node.definition);
          }}
        />
        <ContextMenu.Divider />
        <ContextMenu.Item
          label={t(
            bypassed ? 'tools.bitsmixer.nodes.menu.turnOn' : 'tools.bitsmixer.nodes.menu.bypass'
          )}
          disabled={bypassOff}
          {...(bypassOff && noPair !== null ? { detail: noPair } : { keys: BYPASS_KEYS })}
          onAction={() => {
            toggleBypassOf([nodeId]);
            onClose();
          }}
        />
        <ContextMenu.Item
          label={t('tools.bitsmixer.nodes.menu.repeat')}
          disabled={noPair !== null}
          {...(noPair !== null ? { detail: noPair } : {})}
          onAction={() => {
            // The popover only: nothing changes until its Repeat or Apply
            onClose();
            onRepeat?.([nodeId], 0);
          }}
        />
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

/**
 * What a tool offers for its selected nodes. The menu of each of them has it all, whatever its kind,
 * and the bar at the canvas's bottom (selection-bar.tsx) the most of it; a node alone has only what
 * makes sense for one.
 */
import type { ReactElement } from 'react';
import i18n from 'i18next';
import type { IconType } from 'react-icons';
import { LuTrash2 } from 'react-icons/lu';
import { connectedNodes, type Edge } from '@shared/domain/edges';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { showCopied } from '@ui/copy-feedback';
import { ContextMenu } from '@ui/menu';
import { copyNodes, type CopyingSheet } from '../canvas/copy-nodes';
import { nodeMenuControl } from './copy-id-item';

/** An action on the selection's bar too, in shorter words */
export interface BarAction {
  label: string;
  icon: IconType;
  /** The icon doesn't say it alone: the words show instead of it where they have the room */
  worded?: boolean;
}

export interface SelectionAction {
  id: string;
  label: string;
  bar?: BarAction;
  keys?: string[];
  /** It can't act: why, in a few words, and at length */
  refused?: { detail: string; hint?: string };
  run(): void;
}

export interface SheetGraph {
  nodes: readonly { id: string }[];
  edges: readonly Edge[];
}

/** *Select connected nodes*, from `ids`. The sheet is asked again when it runs: it may have changed */
export function connectAction(
  ids: readonly string[],
  sheet: () => SheetGraph,
  select: (ids: string[]) => void
): SelectionAction {
  const connected = () => {
    const { nodes, edges } = sheet();
    return connectedNodes(nodes, edges, ids);
  };
  return {
    id: 'connected',
    label: i18n.t('ui.selection.connected'),
    refused: connected().every(id => ids.includes(id))
      ? { detail: i18n.t('ui.selection.connectedNone') }
      : undefined,
    run: () => select(connected()),
  };
}

/** Copy, Cut and Duplicate of the nodes. `copied`: they are on the clipboard now */
export function copyActions(
  ids: readonly string[],
  sheet: CopyingSheet,
  copied: () => void,
  refused?: SelectionAction['refused']
): SelectionAction[] {
  return [
    {
      id: 'copy',
      label: i18n.t('ui.copyNodes.copy'),
      keys: shortcutKeys('selection.copy'),
      run: () => {
        if (copyNodes(sheet, ids, 'copy')) copied();
      },
    },
    {
      id: 'cut',
      label: i18n.t('ui.copyNodes.cut'),
      keys: shortcutKeys('selection.cut'),
      refused,
      run: () => void copyNodes(sheet, ids, 'cut'),
    },
    {
      id: 'duplicate',
      label: i18n.t('ui.copyNodes.duplicate'),
      keys: shortcutKeys('selection.duplicate'),
      refused,
      run: () => sheet.duplicate(ids),
    },
  ];
}

/** The selected nodes away, as the Delete key does it */
export function deleteAction(
  ids: readonly string[],
  remove: (ids: readonly string[]) => void,
  refused?: SelectionAction['refused']
): SelectionAction {
  return {
    id: 'delete',
    label: i18n.t('ui.selection.delete'),
    bar: { label: i18n.t('ui.selection.deleteShort'), icon: LuTrash2 },
    keys: shortcutKeys('selection.delete'),
    refused,
    run: () => remove(ids),
  };
}

/** How a tool's selected nodes are offered what they can do */
export interface SelectionOffer {
  selected(): readonly string[];
  /** For several nodes. `copied` shows on the menu's node that they were copied */
  actions(ids: readonly string[], copied: () => void): SelectionAction[];
  /** For a node alone, among its own items */
  alone(ids: readonly string[], copied: () => void): SelectionAction[];
}

export interface NodeSelectionItems {
  /** The node is one of several selected: what its menu offers for them comes first */
  several: boolean;
  block: ReactElement[];
  own: ReactElement[];
}

/** A tool's menu items about the selection, for the menu of one of its nodes */
export const nodeSelectionItems =
  (offer: SelectionOffer) =>
  (nodeId: string, close: () => void): NodeSelectionItems => {
    const selected = offer.selected();
    const item = (action: SelectionAction) => selectionActionItem(action, close);
    const copied = () => showCopied(nodeMenuControl(nodeId));
    if (selected.length < 2 || !selected.includes(nodeId))
      return { several: false, block: [], own: offer.alone([nodeId], copied).map(item) };
    const divider = <ContextMenu.Divider key="selection-divider" />;
    return {
      several: true,
      block: [...offer.actions(selected, copied).map(item), divider],
      own: [],
    };
  };

export function selectionActionItem(action: SelectionAction, close: () => void): ReactElement {
  const { id, label, keys, refused } = action;
  return (
    <ContextMenu.Item
      key={id}
      label={label}
      disabled={refused !== undefined}
      detail={refused?.detail}
      hint={refused?.hint}
      keys={refused ? undefined : keys}
      data={{ 'data-selection-action': id }}
      onAction={() => {
        close();
        action.run();
      }}
    />
  );
}

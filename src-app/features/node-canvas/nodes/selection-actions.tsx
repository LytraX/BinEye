/** What a tool offers for its selected nodes, in the menu of each of them */
import type { ReactElement } from 'react';
import i18n from 'i18next';
import { connectedNodes, type Edge } from '@shared/domain/edges';
import { ContextMenu } from '@ui/menu';

export interface SelectionAction {
  id: string;
  label: string;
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
      onAction={() => {
        close();
        action.run();
      }}
    />
  );
}

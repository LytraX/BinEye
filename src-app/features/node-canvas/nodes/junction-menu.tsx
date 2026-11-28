/**
 * A junction node's menu (task 160), for tools wrapping `JunctionNode`: *Turn a quarter* and the
 * two side submenus, wired to a store's actions. Items with a submenu say the side they hold (a
 * quiet word at the left); the submenu ticks the one it is — with the shared item's SVG check, so
 * the four side items hold one tick column and their labels line up (task 160 fix 1).
 * `deleteItem` is the tool's own wording for removing the dot (which dissolves it: its wires
 * carry on through).
 */
import React from 'react';
import { useTranslation } from '@i18n';
import { ContextMenu } from '@ui/menu';
import { turnJunctionSides } from './junction';
import type { PortSide } from '../geometry/ports';
import { PORT_SIDES } from '../geometry/ports';

export interface JunctionMenuActions {
  turn: (nodeId: string) => void;
  setSide: (nodeId: string, port: 'in' | 'out', side: PortSide) => void;
}

/** The four sides, each with its word: for a tool's own list of them (a submenu or a palette) */
export function useSideWords(): { side: PortSide; label: string }[] {
  const { t } = useTranslation();
  return PORT_SIDES.map(side => ({ side, label: t(`ui.junction.${side}`) }));
}

export function junctionMenuItems(
  t: (key: string) => string,
  nodeId: string,
  sides: { in: PortSide; out: PortSide },
  actions: JunctionMenuActions,
  /** The shortcut worded beside *Turn a quarter*, or `null` for none */
  turnKeys: string[] | null,
  /** *Delete*, in the tool's words (the canvas's own: `junction.delete`) */
  deleteLabel: string,
  onDelete: () => void,
  /** Called after any item is chosen (the menu closes itself, the tool clears its anchor) */
  close: () => void
): React.ReactNode[] {
  const sideItem = (port: 'in' | 'out', side: PortSide) => (
    <ContextMenu.Item
      key={`${port}-${side}`}
      label={t(`ui.junction.${side}`)}
      checked={sides[port] === side}
      onAction={() => {
        close();
        actions.setSide(nodeId, port, side);
      }}
    />
  );
  return [
    <ContextMenu.Item
      key="turn"
      label={t('ui.junction.turn')}
      {...(turnKeys && turnKeys.length > 0 ? { keys: turnKeys } : {})}
      onAction={() => {
        close();
        actions.turn(nodeId);
      }}
    />,
    <ContextMenu.Item
      key="in"
      label={t('ui.junction.inputSide')}
      detail={t(`ui.junction.${sides.in}`)}
    >
      {PORT_SIDES.map(side => sideItem('in', side))}
    </ContextMenu.Item>,
    <ContextMenu.Item
      key="out"
      label={t('ui.junction.outputSide')}
      detail={t(`ui.junction.${sides.out}`)}
    >
      {PORT_SIDES.map(side => sideItem('out', side))}
    </ContextMenu.Item>,
    <ContextMenu.Divider key="divider" />,
    <ContextMenu.Item
      key="delete"
      label={deleteLabel}
      onAction={() => {
        close();
        onDelete();
      }}
    />,
  ];
}

export { turnJunctionSides };

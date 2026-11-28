/**
 * The Reroute as BitsMixer draws it (task 160): the shared canvas's junction dot, dressed in the
 * node background, wired to the sheet's store — its menu turns the dot, says which side a socket
 * sits on, and deletes it (which dissolves it: the wires that passed through carry on). Its sockets
 * hover like every other port (`nodePortHover`), and carry a wire's fade when they have none. A
 * selected dot wears the sheet's own quiet outline, like any other selected node (task 160 fix 1).
 */
import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { JunctionDot } from '@features/node-canvas/nodes/junction-node';
import { themeColor } from '@shared/theme/theme';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { wiredPortsKey, wiredPortsOf } from '@/bitsmixer/stores/ports';
import type { RerouteNode } from '@/bitsmixer/stores/types';
import { nodePortHover } from './port-hover';

const NODE_BACKGROUND = themeColor('tools.bitsmixer.nodes.background');
const SELECTED = themeColor('tools.bitsmixer.nodes.selected');

interface RerouteNodeViewProps {
  node: RerouteNode;
  onDragStart: (e: React.MouseEvent, nodeId: string) => void;
  onConnectionMouseDown: (
    e: React.MouseEvent,
    nodeId: string,
    pointId: string,
    type: 'transmitter' | 'receiver',
    label?: string
  ) => void;
  spacePressed: boolean;
  hoveredPointId: string | null;
  activePortKey: string | null;
  invalidPorts: ReadonlySet<string>;
  zIndex?: number;
  onClick?: (e: React.MouseEvent, nodeId: string) => void;
}

export function RerouteNodeView({ node, onClick, ...rest }: RerouteNodeViewProps) {
  const { t } = useTranslation();
  // Which of its two sockets has a wire (faded without one, as every port is)
  const wiredKey = useSheetStore(s => wiredPortsKey(s.edges, node.id));
  const wiredPorts = useMemo(() => wiredPortsOf(wiredKey), [wiredKey]);
  // Selected: the dot wears the sheet's outline (task 160 fix 1: a plain click selects it now)
  const selected = useSheetStore(s => s.selected.includes(node.id));

  return (
    <JunctionDot
      {...rest}
      node={node}
      wiredPorts={wiredPorts}
      ground={NODE_BACKGROUND}
      selected={selected}
      selectedColor={SELECTED}
      portHover={portId => nodePortHover(useSheetStore.getState(), node.id, portId)}
      menu={{
        turn: id => useSheetStore.getState().rotateReroutes([id]),
        setSide: (id, port, side) =>
          useSheetStore
            .getState()
            .setRerouteSide(id, port === 'in' ? { sideIn: side } : { sideOut: side }),
      }}
      turnKeys={['Alt', 'R']}
      deleteLabel={t('tools.bitsmixer.nodes.reroute.delete')}
      onDelete={() => useSheetStore.getState().removeNode(node.id)}
      onClick={onClick}
    />
  );
}

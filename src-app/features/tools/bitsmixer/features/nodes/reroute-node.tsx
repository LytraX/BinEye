import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { JunctionDot } from '@features/node-canvas/nodes/junction-node';
import { DEFAULT_JUNCTION_DIRECTIONS } from '@shared/format/common/junction';
import { themeCssColor } from '@shared/theme/theme';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { nodeAddress } from '@/bitsmixer/stores/node-name';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import type { RerouteNode } from '@shared/tools/bitsmixer/projection/sheet';
import { nodePage } from './node-page';
import { selectionItems } from './selection-actions';
import { nodePortHover } from './port-hover';

const NODE_BACKGROUND = themeCssColor('tools.bitsmixer.nodes.background');
const SELECTED = themeCssColor('tools.bitsmixer.nodes.selected');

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
  const wiredPorts = useMemo(() => wiredPortsOf(wiredKey).ports, [wiredKey]);
  const selected = useSheetStore(s => s.selected.includes(node.id));

  return (
    <JunctionDot
      {...rest}
      node={node}
      wiredPorts={wiredPorts}
      ground={NODE_BACKGROUND}
      selected={selected}
      selectedColor={SELECTED}
      portHover={(portId, stateOnly) =>
        nodePortHover(useSheetStore.getState(), node.id, portId, stateOnly)
      }
      menu={{
        turn: id => useSheetStore.getState().rotateReroutes([id]),
        reset: id => useSheetStore.getState().setRerouteDirections(id, DEFAULT_JUNCTION_DIRECTIONS),
        address: nodeAddress,
        selection: selectionItems,
      }}
      page={nodePage(node)}
      onAngleChange={(id, port, angle) =>
        useSheetStore
          .getState()
          .setRerouteDirections(id, port === 'in' ? { angleIn: angle } : { angleOut: angle })
      }
      turnKeys={shortcutKeys('reroute.turn')}
      deleteKeys={shortcutKeys('selection.delete')}
      deleteLabel={t('tools.bitsmixer.nodes.reroute.delete')}
      onDelete={() => useSheetStore.getState().removeNode(node.id)}
      onClick={onClick}
    />
  );
}

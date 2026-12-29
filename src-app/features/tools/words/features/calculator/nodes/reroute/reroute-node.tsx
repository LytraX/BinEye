import React, { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_JUNCTION_DIRECTIONS } from '@shared/format/common/junction';
import { shortcutKeys } from '@shared/shortcuts/shortcuts';
import { themeCssColor } from '@shared/theme/theme';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import { JunctionDot } from '@features/node-canvas/nodes/junction-node';
import type { JunctionPort } from '@shared/format/common/junction';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { nodeAddress } from '@/words/stores/node-name';
import { sheetEdges } from '../../hooks/sheet-values';
import { isKind } from '@shared/tools/words/node-types/models';
import { nodePage } from '../../node-types/node-page';
import { rerouteModel } from '@shared/tools/words/node-types/reroute/model';
import type { KindNodeProps } from '../../node-types/types';
import { SELECTED, useSelected } from '../base/node-frame';
import { selectionItems } from '../base/selection-actions';
import { calculatorPortHover } from '../port-hover';

const NODE_GROUND = themeCssColor('tools.words.sheets.calculator.nodes.background');

const MENU = {
  address: nodeAddress,
  selection: selectionItems,
  turn: (id: string) => useCalculatorStore.getState().turnReroutes([id]),
  reset: (id: string) =>
    useCalculatorStore.getState().setRerouteDirections(id, DEFAULT_JUNCTION_DIRECTIONS),
};

function handleAngleChange(id: string, port: JunctionPort, angle: number) {
  useCalculatorStore
    .getState()
    .setRerouteDirections(id, port === 'in' ? { angleIn: angle } : { angleOut: angle });
}

/** A Reroute: the node canvas's dot (REROUTE.md), with the calculator's hovers, menu and store */
const RerouteNodeComponent: React.FC<KindNodeProps> = ({
  node,
  zIndex,
  spacePressed,
  hoveredPointId,
  activePortKey,
  invalidPorts,
  onDragStart,
  onConnectionMouseDown,
  onClick,
}) => {
  if (!isKind(node, 'reroute')) {
    throw new Error('RerouteNode can only render nodes of type "reroute"');
  }

  const { t } = useTranslation();
  const { id } = node;
  // A string, so a wire's change elsewhere doesn't draw the dot again
  const sheetId = useCalculatorStore(state => state.sheetId);
  const wiredKey = useDocumentStore(state =>
    wiredPortsKey(sheetEdges(selectCalculatorSheet(state, sheetId)), id)
  );
  const wiredPorts = useMemo(() => wiredPortsOf(wiredKey).ports, [wiredKey]);
  const selected = useSelected(id);
  const portHover = useCallback(
    (portId: JunctionPort, stateOnly = false) => {
      const port = rerouteModel.ports(node).find(def => def.id === portId);
      return port && calculatorPortHover(id, port, stateOnly);
    },
    [id, node]
  );

  return (
    <JunctionDot
      node={node}
      zIndex={zIndex}
      spacePressed={spacePressed}
      hoveredPointId={hoveredPointId}
      activePortKey={activePortKey}
      invalidPorts={invalidPorts}
      wiredPorts={wiredPorts}
      ground={NODE_GROUND}
      portHover={portHover}
      menu={MENU}
      page={nodePage(node)}
      selected={selected}
      selectedColor={SELECTED}
      onAngleChange={handleAngleChange}
      turnKeys={shortcutKeys('reroute.turn')}
      deleteKeys={shortcutKeys('selection.delete')}
      deleteLabel={t('tools.words.nodes.rerouteDelete')}
      onDelete={() => useCalculatorStore.getState().removeNode(id)}
      onDragStart={onDragStart}
      onConnectionMouseDown={onConnectionMouseDown}
      onClick={onClick}
    />
  );
};

export const RerouteNode = React.memo(RerouteNodeComponent);

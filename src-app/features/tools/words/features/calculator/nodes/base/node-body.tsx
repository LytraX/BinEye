import { useCallback, useMemo } from 'react';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { themeColor } from '@shared/theme/theme';
import { BaseNode, type BaseNodeProps } from '@features/node-canvas/nodes/base-node';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { sheetEdges } from '../../hooks/sheet-values';
import { isKind, kindOf } from '../../node-types/models';
import { shapedPorts } from '../../node-types/port-shapes';
import { calculatorPortHover } from '../port-hover';

type NodeBodyProps = Omit<
  BaseNodeProps,
  'nodeId' | 'wiredPorts' | 'portGround' | 'portHover' | 'twinSockets'
> & { node: CalculatorNode };

const NODE_GROUND = themeColor('tools.words.sheets.calculator.nodes.background');

/**
 * Every calculator node's body: the node canvas's, with what its ports say the same way on every
 * kind (their shapes, the strength of a wired and a free one, their hovers)
 */
export function NodeBody({ node, connectionDefinitions, ...props }: NodeBodyProps) {
  const { id } = node;
  const kind = kindOf(node);
  const operation = isKind(node, 'operation') ? node.operation : undefined;
  const ports = useMemo(
    () => shapedPorts(kind, operation, connectionDefinitions),
    [kind, operation, connectionDefinitions]
  );

  // Strings, so a wire's change re-renders only the two nodes it ends at
  const sheetId = useCalculatorStore(state => state.sheetId);
  const wiredKey = useDocumentStore(state =>
    wiredPortsKey(sheetEdges(selectCalculatorSheet(state, sheetId)), id)
  );
  const wiredPorts = useMemo(() => wiredPortsOf(wiredKey).ports, [wiredKey]);

  const portHover = useCallback(
    (port: ConnectionPointDefinition) => calculatorPortHover(id, port),
    [id]
  );

  return (
    <BaseNode
      {...props}
      nodeId={id}
      connectionDefinitions={ports}
      wiredPorts={wiredPorts}
      portGround={NODE_GROUND}
      portHover={portHover}
    />
  );
}

import { type RefObject, useCallback, useMemo } from 'react';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { themeCssColor } from '@shared/theme/theme';
import { BaseNode, type BaseNodeProps } from '@features/node-canvas/nodes/base-node';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { wiredPortsKey, wiredPortsOf } from '@features/node-canvas/graph/wired-ports';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { selectCalculatorSheet, useDocumentStore } from '@/words/stores/document-store';
import { sheetEdges } from '../../hooks/sheet-values';
import { isKind, kindOf } from '@shared/tools/words/node-types/models';
import { shapedPorts } from '@shared/tools/words/node-types/port-shapes';
import { calculatorPortHover } from '../port-hover';

type NodeBodyProps = Omit<
  BaseNodeProps,
  'nodeId' | 'wiredPorts' | 'portGround' | 'portHover' | 'twinSockets'
> & {
  node: CalculatorNode;
  /** The header's title (`NodeHeader`'s `titleRef`): the input twins stand beside its text */
  titleRef: RefObject<HTMLElement | null>;
};

const NODE_GROUND = themeCssColor('tools.words.sheets.calculator.nodes.background');

/** The header's More and Close, 20 px each at 4 px from its ends */
const HEADER_BUTTONS = 24;

/**
 * Every calculator node's body: the node canvas's, with what its ports say the same way on every
 * kind (their shapes, the strength of a wired and a free one, their hovers) and their twin sockets
 */
export function NodeBody({ node, titleRef, connectionDefinitions, ...props }: NodeBodyProps) {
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
  const twinsKey = useDocumentStore(state =>
    wiredPortsKey(sheetEdges(selectCalculatorSheet(state, sheetId)), id, 'twin')
  );
  const twinSockets = useMemo(
    () => ({ wired: wiredPortsOf(twinsKey).ports, titleRef, inset: HEADER_BUTTONS }),
    [twinsKey, titleRef]
  );

  const portHover = useCallback(
    (port: ConnectionPointDefinition, stateOnly = false) =>
      calculatorPortHover(id, port, stateOnly),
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
      twinSockets={twinSockets}
    />
  );
}

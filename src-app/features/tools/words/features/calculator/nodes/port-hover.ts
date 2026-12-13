/**
 * A calculator port's hover: what it carries, its side and its wires in the sentences both
 * tools share, then the port's own description on a second line. Read from the stores when the
 * pointer reaches the port, so no node re-renders for a hover's words.
 */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import { nodeEdges } from '@features/node-canvas/graph/edges';
import { portSentence, portSide, portWires } from '@features/node-canvas/nodes/port-hover';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import {
  selectCalculatorSheet,
  selectNumberSheet,
  useDocumentStore,
} from '@/words/stores/document-store';
import { sheetEdges, sheetNodes } from '../hooks/sheet-values';
import { isKind, kindOf, modelOf } from '../node-types/models';
import { nodeTitle } from '../node-types/node-titles';
import { isReferencedNumberNode } from '../node-types/number/model';
import { portCarries, type PortCarries } from '../node-types/port-shapes';

/** What a port carries, in a hover's words: "a number", "one bit: yes or no" */
const CARRIES_KEYS: Record<PortCarries, TranslationKey> = {
  number: 'tools.words.nodes.portCarries.number',
  bit: 'tools.words.nodes.portCarries.bit',
  mapper: 'tools.words.nodes.portCarries.mapper',
};

/** What a kind of port carries and its side, "A number in.", with the port's name if it has one */
export function carriesSentence(carries: PortCarries, side: 'in' | 'out', label?: string): string {
  return portSentence(portSide(side, i18n.t(CARRIES_KEYS[carries])), label);
}

/**
 * What a port of `node` carries and its side, whether it's on a sheet or not (a sidebar entry's). A
 * port among others on its side says its label first ("B: a number in.").
 */
export function portWords(
  node: CalculatorNode,
  ports: readonly ConnectionPointDefinition[],
  port: ConnectionPointDefinition
): string {
  const operation = isKind(node, 'operation') ? node.operation : undefined;
  const several = ports.filter(p => p.type === port.type).length > 1;
  return carriesSentence(
    portCarries(kindOf(node), operation, port),
    port.type === 'receiver' ? 'in' : 'out',
    several ? port.label : undefined
  );
}

/**
 * The hover of a port of the shown sheet's node `nodeId`: what it carries and its wires, then its
 * own description.
 */
export function calculatorPortHover(
  nodeId: string,
  port: ConnectionPointDefinition
): string | undefined {
  const document = useDocumentStore.getState();
  const sheet = selectCalculatorSheet(document, useCalculatorStore.getState().sheetId);
  const nodes = sheetNodes(sheet);
  const node = nodes.find(n => n.id === nodeId);
  if (!node) return undefined;

  const titleOf = (id: string): string => {
    const other: CalculatorNode | undefined = nodes.find(n => n.id === id);
    if (!other) return id;
    return nodeTitle(
      other,
      isReferencedNumberNode(other)
        ? selectNumberSheet(document, other.refId)?.displayName
        : undefined
    );
  };

  const side = port.type === 'receiver' ? 'in' : 'out';
  const ports = modelOf(node)?.ports(node) ?? [];

  const edges = nodeEdges(sheetEdges(sheet), nodeId);
  let wires: Parameters<typeof portWires>[0] = null;
  if (side === 'in') {
    const edge = edges.find(e => e.to.node === nodeId && e.to.port === port.id);
    if (edge) wires = { from: titleOf(edge.from.node) };
  } else {
    const to = edges.filter(e => e.from.node === nodeId && e.from.port === port.id);
    if (to.length > 0) wires = { to: to.map(e => titleOf(e.to.node)) };
  }

  const words = `${portWords(node, ports, port)} ${portWires(wires)}`;
  const own = port.description
    ? i18n.t(port.description.key, port.description.values ?? {})
    : undefined;
  return own ? `${words}\n${own}` : words;
}

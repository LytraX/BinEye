/**
 * A calculator port's hover: what it carries, its side and its wires in the sentences both
 * tools share, then the port's own description on a line of its own; an invalid port says why
 * before both. Read from the stores when the
 * pointer reaches the port, so no node re-renders for a hover's words.
 */
import i18n from 'i18next';
import type { TranslationKey } from '@i18n';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { ConnectionPointDefinition, PortDescription, PortType } from '@shared/domain/ports';
import { nodeEdges, type PortRef } from '@shared/domain/edges';
import { portSentence, portSide, portWires } from '@features/node-canvas/nodes/port-hover';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import {
  selectCalculatorSheet,
  selectNumberSheet,
  useDocumentStore,
} from '@/words/stores/document-store';
import { invalidPortReason } from '@shared/tools/words/edit/connection-helpers';
import { selectSheetValues, sheetEdges, sheetNodes } from '../hooks/sheet-values';
import { isKind, kindOf, modelOf } from '@shared/tools/words/node-types/models';
import { nodeTitle } from '@shared/tools/words/node-titles';
import { isReferencedNumberNode } from '@shared/tools/words/node-types/number/model';
import { portCarries, type PortCarries } from '@shared/tools/words/node-types/port-shapes';
import {
  carriesFrom,
  carriesInto,
  rerouteCarries,
} from '@shared/tools/words/node-types/reroute/wires';

/** What a port carries, in a hover's words: "a number", "one bit: yes or no" */
const CARRIES_KEYS: Record<PortCarries, TranslationKey> = {
  number: 'tools.words.nodes.portCarries.number',
  bit: 'tools.words.nodes.portCarries.bit',
  mapper: 'tools.words.nodes.portCarries.mapper',
};

/** The words of what a wire carries; `null` is a wire nothing says it of yet */
function carriesWords(carries: PortCarries | null): string {
  return i18n.t(carries ? CARRIES_KEYS[carries] : 'tools.words.nodes.portCarries.any');
}

/** What a kind of port carries and its side, "A number in.", with the port's name if it has one */
export function carriesSentence(
  carries: PortCarries | null,
  side: 'in' | 'out',
  label?: string
): string {
  return portSentence(portSide(side, carriesWords(carries)), label);
}

/**
 * What a port of `node` carries and its side, whether it's on a sheet or not (a sidebar entry's). A
 * port among others on its side says its label first ("B: a number in."). A Reroute's carries what
 * its wire does, `carried`.
 */
export function portWords(
  node: CalculatorNode,
  ports: readonly ConnectionPointDefinition[],
  port: ConnectionPointDefinition,
  carried: PortCarries | null = null
): string {
  const operation = isKind(node, 'operation') ? node.operation : undefined;
  const several = ports.filter(p => p.type === port.type).length > 1;
  return carriesSentence(
    isKind(node, 'reroute') ? carried : portCarries(kindOf(node), operation, port),
    port.type === 'receiver' ? 'in' : 'out',
    several ? port.label : undefined
  );
}

function describe(description: PortDescription | undefined): string | undefined {
  return description && i18n.t(description.key, description.values ?? {});
}

/**
 * The hover of a port of the shown sheet's node `nodeId`: why it's invalid, if it is, then what it
 * carries and its wires, then its own description.
 */
export function calculatorPortHover(
  nodeId: string,
  port: ConnectionPointDefinition,
  stateOnly = false
): string | undefined {
  const document = useDocumentStore.getState();
  const { sheetId } = useCalculatorStore.getState();
  const sheet = selectCalculatorSheet(document, sheetId);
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

  const carried = isKind(node, 'reroute') ? rerouteCarries(nodes, sheetEdges(sheet), nodeId) : null;
  const words = `${portWords(node, ports, port, carried)} ${portWires(wires)}`;
  const values = selectSheetValues(document, sheetId);
  const reason = invalidPortReason(
    nodes,
    sheetEdges(sheet),
    {
      portValues: values.ports,
      nodeBitResolutions: values.bitResolutions,
      references: values.references,
    },
    values.invalidPorts,
    { node: nodeId, port: port.id }
  );
  if (stateOnly)
    return [describe(reason), wires && portWires(wires)].filter(Boolean).join('\n') || undefined;
  return [describe(reason), words, describe(port.description)].filter(Boolean).join('\n');
}

/**
 * What a wire drawn from a port of the shown sheet carries, or, drawn backwards from an input, what
 * that port wants: the popover's line for a wire let go on empty canvas
 */
export function wireWords(port: PortRef & { type: PortType }): string {
  const { sheetId } = useCalculatorStore.getState();
  const sheet = selectCalculatorSheet(useDocumentStore.getState(), sheetId);
  const forward = port.type === 'transmitter';
  const carries = (forward ? carriesFrom : carriesInto)(sheetNodes(sheet), sheetEdges(sheet), port);
  // The comma of "one bit: yes or no," is for the hover's ", out."
  const type = carriesWords(carries).replace(/,$/, '');
  return i18n.t(forward ? 'ui.dropAdd.carrying' : 'ui.dropAdd.wanted', { type });
}

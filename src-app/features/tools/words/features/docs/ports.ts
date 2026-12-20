/** A node's ports in words: their names, what they carry and what their hovers say of them */
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { DocNodePort } from '@shared/docs/nodes-reference';
import { isOperationFlag } from '@shared/format/words';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { isKind, kindOf } from '@shared/tools/words/node-types/models';
import { hasCarryRow } from '@shared/tools/words/node-types/operation/model';
import {
  CARRY_OUT_PORT,
  isWrappingOperation,
  raisableFlags,
} from '@shared/tools/words/node-types/operation/operations';
import { portCarries, type PortCarries } from '@shared/tools/words/node-types/port-shapes';
import type { EntryKey } from './examples';
import { portsOf } from './example-graph';
import { flagName } from './settings';
import type { WordsTexts } from './words-of';

/** What a port carries; a Reroute's has no type of its own */
export const carries = (node: CalculatorNode, port: ConnectionPointDefinition): PortCarries =>
  portCarries(kindOf(node), isKind(node, 'operation') ? node.operation : undefined, port);

export function portName(
  key: EntryKey,
  node: CalculatorNode,
  port: ConnectionPointDefinition,
  words: WordsTexts
): string {
  const { portNames, ports } = words.docs;
  const own = ports[key]?.[port.id];
  if (own) return own.name;
  if (isKind(node, 'operation') && port.type === 'transmitter') {
    if (isOperationFlag(port.id)) return flagName(port.id, node.operation, words);
    if (port.id === CARRY_OUT_PORT) return portNames.carry;
    return hasCarryRow(node.operation) ? portNames.sum : portNames.result;
  }
  if (!port.label) throw new Error(`${key}: the port "${port.id}" has no name`);
  return port.label;
}

function docPort(
  key: EntryKey,
  node: CalculatorNode,
  port: ConnectionPointDefinition,
  words: WordsTexts
): DocNodePort {
  const { t, docs } = words;
  const name = portName(key, node, port, words);
  const { description } = port;
  const text =
    docs.ports[key]?.[port.id]?.text ?? (description && t(description.key, description.values));
  if (text === undefined) throw new Error(`${key}: nothing says what the port "${port.id}" is`);
  // The hover's words end with a comma where the port's side follows
  const type = t(
    `tools.words.nodes.portCarries.${port.dataType === undefined ? 'any' : carries(node, port)}`
  ).replace(/,$/, '');
  const flag = isKind(node, 'operation') && port.type === 'transmitter' && isOperationFlag(port.id);
  return {
    id: port.id,
    name,
    type,
    // A hover that only repeats the name adds nothing beside it
    text: text === name ? '' : text,
    ...(flag ? { when: docs.flagOn.replace('{{flag}}', name) } : {}),
  };
}

/** What an edit calls the outputs a selector's setting makes, by the page's name for all of them */
const OWN_PORTS: Record<string, string> = {
  words: 'output-<bits>-<index>',
  ranges: '<id of the range>',
};

/** An entry's ports, those its settings add too */
export function docPorts(
  key: EntryKey,
  node: CalculatorNode,
  words: WordsTexts
): { inputs: DocNodePort[]; outputs: DocNodePort[] } {
  const all = isKind(node, 'operation')
    ? {
        ...node,
        flags: [...raisableFlags(node.operation)],
        ...(isWrappingOperation(node.operation) ? { wrap: true } : {}),
      }
    : node;
  const own = words.docs.outputs[key];
  // The flags as the node has their rows; the result stays before them
  const flags: readonly string[] = isKind(node, 'operation') ? raisableFlags(node.operation) : [];
  const rowOf = (id: string) => flags.indexOf(id);
  const ports = portsOf(all);
  const of = (type: ConnectionPointDefinition['type']) =>
    ports.filter(port => port.type === type).map(port => docPort(key, all, port, words));
  return {
    inputs: of('receiver'),
    outputs: own
      ? [
          {
            ...own,
            key: OWN_PORTS[own.id],
            type: words.t('tools.words.nodes.portCarries.number'),
          },
        ]
      : of('transmitter').sort((a, b) => rowOf(a.id) - rowOf(b.id)),
  };
}

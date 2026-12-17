/** Words' nodes as the documentation draws them: one alone, and an example with its values */
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { Drawing, DrawnNode, DrawnPort, DrawnValue } from '@shared/docs/drawing';
import { fill } from '@shared/docs/texts';
import { FLOAT_FORMATS } from '@shared/utils/float/formats';
import type { ConnectionPointDefinition } from '@features/node-canvas/geometry/ports';
import { gateIconKind } from '../calculator/nodes/operator/gate-icon';
import { isKind, kindOf } from '../calculator/node-types/models';
import type { PaletteEntry } from '../calculator/node-types/palette';
import type { EntryKey, NodeExample, Word } from './examples';
import { portsOf, resultId, sourceId, type ExampleGraph } from './example-graph';
import { carries, portName } from './ports';
import { nodeSettings } from './settings';
import type { WordsTexts } from './words-of';

/** A category of the drawing is a node colour of Words' */
export const categoryOf = (token: PaletteEntry['colorToken']) => `words/${token}`;

/** The bits of a value in a base of 2 to the power of `step`, with its zeros in front */
const digits = ({ value, bits }: Word, base: 2 | 16) =>
  (base === 16 ? '0x' : '') +
  BigInt.asUintN(bits, value)
    .toString(base)
    .padStart(bits / (base === 16 ? 4 : 1), '0');

function drawnValue(word: Word, { docs }: WordsTexts): DrawnValue {
  const { value, bits, signed, float, also } = word;
  const lines = [float?.text ?? String(value)];
  if (also) lines.push(digits(word, also === 'hex' ? 16 : 2));
  const { value: notes } = docs;
  return {
    form: 'text',
    text: lines.join('\n'),
    note: float
      ? FLOAT_FORMATS[float.format].label
      : bits === 1
        ? notes.bit
        : fill(signed ? notes.signed : notes.unsigned, { bits }),
  };
}

/** A node as it's drawn: by its kind, as its body is what tells the kinds apart */
function drawnKind(node: CalculatorNode): DrawnNode['kind'] {
  switch (node.type) {
    case 'number':
    case 'switch':
      return 'input';
    case 'monitor':
      return 'result';
    case 'reroute':
      return 'dot';
    default:
      return 'op';
  }
}

function iconOf(node: CalculatorNode): string | undefined {
  if (node.type === 'switch') return 'switch';
  if (node.type === 'number') return 'refId' in node && node.refId !== null ? 'link' : 'number';
  return node.type === 'monitor' ? (kindOf(node) ?? undefined) : undefined;
}

interface NodeDrawing {
  entry: PaletteEntry;
  node: CalculatorNode;
  title: string;
  words: WordsTexts;
  /** An example's: what is wired, and the settings it names. Without it, the node alone */
  example?: NodeExample;
  value?: DrawnValue;
}

function drawnNode({ entry, node, title, words, example, value }: NodeDrawing): DrawnNode {
  const key = entry.key as EntryKey;
  const wiredPorts = { ...example?.inputs, ...example?.results };
  const kind = drawnKind(node);
  const drawnPort = (port: ConnectionPointDefinition): DrawnPort => {
    // The value's own port stands beside it, without a name; the rest have rows
    const bare = kind === 'input' ? port.id === 'output' : kind !== 'op';
    return {
      id: port.id,
      label: bare ? '' : portName(key, node, port, words),
      type: carries(node, port),
      words: '',
      ...(port.id in wiredPorts ? { wired: true } : {}),
    };
  };
  const ports = portsOf(node);
  const mark = isKind(node, 'operation') ? gateIconKind(node.operation) : null;
  const icon = iconOf(node);
  // A value that comes by a wire takes its control's place
  const isWired = (field: string) => field === 'amount' && 'input-b' in wiredPorts;
  return {
    id: node.id,
    kind,
    title,
    category: categoryOf(entry.colorToken),
    ...(icon ? { icon } : {}),
    ...(mark ? { mark } : {}),
    inputs: ports.filter(p => p.type === 'receiver').map(drawnPort),
    params: nodeSettings(key, node, words).flatMap(({ id, name, row }) =>
      row && !isWired(row.field) && (!example || row.field in (example.settings ?? {}))
        ? [{ id, label: name, value: row.value }]
        : []
    ),
    outputs: ports.filter(p => p.type === 'transmitter').map(drawnPort),
    ...(value ? { value } : {}),
  };
}

/** What a node shows before anything is wired to it */
function emptyValue(node: CalculatorNode, { t, docs }: WordsTexts): DrawnValue | undefined {
  if (node.type === 'monitor')
    return { form: 'text', text: t('tools.words.nodes.monitorEmpty.noValue') };
  if (node.type === 'switch') return { form: 'text', text: t('tools.words.nodes.switchOff') };
  if (node.type !== 'number') return undefined;
  return drawnValue({ value: 0n, bits: node.refId === null ? 8 : 64, signed: false }, { t, docs });
}

/** The node alone */
export function nodeDrawing(
  entry: PaletteEntry,
  node: CalculatorNode,
  title: string,
  words: WordsTexts
): Drawing {
  const value = emptyValue(node, words);
  return {
    tool: 'words',
    nodes: [drawnNode({ entry, node, title, words, ...(value ? { value } : {}) })],
    wires: [],
  };
}

export function exampleDrawing(
  entry: PaletteEntry,
  { node, edges }: ExampleGraph,
  example: NodeExample,
  title: string,
  words: WordsTexts
): Drawing {
  const key = entry.key as EntryKey;
  const { holds, shows, inputs = {}, results = {} } = example;
  const ports = portsOf(node);
  const portOf = (id: string) => ports.find(p => p.id === id) as ConnectionPointDefinition;
  const shown: DrawnValue | undefined = holds
    ? drawnValue(holds, words)
    : shows &&
      ('text' in shows ? { form: 'text', text: shows.text } : drawnValue(shows.value, words));
  const end = (word: Word, port: string): DrawnPort => ({
    id: port,
    label: '',
    type: port === 'mapper-a' ? 'mapper' : word.bits === 1 ? 'bit' : 'number',
    words: '',
    wired: true,
  });
  return {
    tool: 'words',
    nodes: [
      ...Object.entries(inputs).map(([port, word]): DrawnNode => {
        const from = edges.find(e => e.to.node === node.id && e.to.port === port)?.from.port ?? '';
        return {
          id: sourceId(port),
          kind: 'input',
          title: portName(key, node, portOf(port), words),
          category: categoryOf('number'),
          icon: word.bits === 1 ? 'switch' : 'number',
          inputs: [],
          params: [],
          outputs: [end(word, from)],
          value: drawnValue(word, words),
        };
      }),
      drawnNode({ entry, node, title, words, example, ...(shown ? { value: shown } : {}) }),
      ...Object.entries(results).map(
        ([port, word]): DrawnNode => ({
          id: resultId(port),
          kind: 'result',
          title: portName(key, node, portOf(port), words),
          category: categoryOf('monitor'),
          icon: 'monitor.number',
          // A monitor takes any number, so its port is one's whatever arrives
          inputs: [{ ...end(word, 'input'), type: 'number' }],
          params: [],
          outputs: [],
          value: drawnValue(word, words),
        })
      ),
    ],
    wires: edges.map(({ from, to }) => ({ from: { ...from }, to: { ...to } })),
  };
}

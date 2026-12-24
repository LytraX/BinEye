/**
 * A drawn graph: an op alone, or an example's, with its inputs' values and its expected results.
 * It is the data of the drawing; `drawing-layout.ts` places it and the app draws it.
 */
import type { Tool } from '../domain/tools';
import { paramShown, type OpExample, type OpSpec, type OpTexts } from '../tools/bitsmixer/op-spec';
import { listOf, takesListWhole, typing, type PortLike } from '../tools/bitsmixer/list-types';
import { defaultParam, isDefaultValue } from '../tools/bitsmixer/projection/op-defaults';
import {
  isTemplateOp,
  nodeSpec,
  templatePagePort,
  templateSlotOf,
  templateSlotWord,
} from '../tools/bitsmixer/projection/template';
import { fill } from './texts';

export interface DrawnPort {
  id: string;
  label: string;
  /** What it carries, by which it has its shape: a value's type, or `list` */
  type: string;
  /** The type in words, as the node has it */
  words: string;
  /** A list port's item types */
  items?: readonly string[];
  /** It takes a list whole, besides its own type */
  whole?: boolean;
  wired?: boolean;
}

export interface DrawnParam {
  id: string;
  label: string;
  /** None when the value comes by a wire */
  value?: string;
  /** The value is written in hex */
  hex?: boolean;
  /** The type of its port, when a wire gives its value */
  port?: string;
}

/** How a row stands out from the others */
export type RowLook = 'good' | 'bad' | 'quiet';

export interface DrawnValue {
  /**
   * `rows`: lines as a view lays them out, never wrapped; `picture`: an image, with `text` under it
   */
  form: 'text' | 'hex' | 'rows' | 'picture';
  text: string;
  /** The rows that stand out, by their numbers from 0 */
  looks?: Readonly<Record<number, RowLook>>;
  /** A picture's address */
  src?: string;
  /** What else is known of it, on a quiet line of its own: "16 bits, unsigned" */
  note?: string;
}

export interface DrawnNode {
  id: string;
  /** `dot`: a wire's bend, a circle without words */
  kind: 'op' | 'input' | 'result' | 'dot';
  title: string;
  /** An op's category or a node's group; an input's and a result's nodes have their own colours */
  category: string;
  /** The header's icon, by the tool's name for it, where the kind alone doesn't say which; `''`: none */
  icon?: string;
  /** The symbol in the body's corner (a gate's), by the tool's name for it */
  mark?: string;
  /** An op's page */
  address?: string;
  inputs: DrawnPort[];
  params: DrawnParam[];
  outputs: DrawnPort[];
  /** Ports it has and doesn't show, in words */
  more?: string;
  value?: DrawnValue;
  /** The words of the error the example ends in, in place of a value */
  error?: string;
}

export interface PortRef {
  node: string;
  port: string;
}

export interface DrawnWire {
  from: PortRef;
  to: PortRef;
}

export interface Drawing {
  /** Whose nodes they are: the app draws them in its colours, icons and port shapes */
  tool: Tool;
  nodes: DrawnNode[];
  wires: DrawnWire[];
}

/** What a drawing needs of an op, and the words for it */
export interface DrawnOp {
  spec: OpSpec;
  texts: OpTexts;
  address?: string;
}

export interface DrawingWords {
  input: string;
  result: string;
  emptyList: string;
  moreInputs: string;
  moreOutputs: string;
  typeWords: (type: string, items?: readonly string[]) => string;
  paramValue: (op: DrawnOp, param: OpSpec['params'][number], value: unknown) => string;
  /** An image's size and pixel format, from the engine's bytes */
  imageText: (hex: string) => string;
  /** An error's words, its key as the engine gives it (`<op id>.errors.<name>`) */
  errorWords: (key: string, values: Record<string, string>) => string;
}

/**
 * The parameters that say what the op does (Arithmetic's ADD, Reduce's Sum), by the id they have in
 * every op: an example's nodes show them at their default too
 */
const SAYS_WHAT: readonly string[] = ['operation', 'by'];

/** The outputs a node of several shows at most, when nothing is wired to them */
const OUTPUTS_SHOWN = 4;
const INPUTS_SHOWN = 4;

export function portRef(ref: string): PortRef {
  const [node, port] = ref.split('.');
  return { node, port };
}

/**
 * An example's wires, between the ports its nodes have in the app: Template's are named by its
 * slots there, and numbered in the engine's graph
 */
export function exampleWires({ graph }: OpExample): DrawnWire[] {
  return graph.wires.map(wire => {
    const to = portRef(wire.to);
    const node = graph.nodes[to.node];
    const port =
      node.type === 'op' && isTemplateOp(node.op)
        ? templatePagePort(node.params ?? {}, to.port)
        : to.port;
    return { from: portRef(wire.from), to: { node: to.node, port } };
  });
}

/** A port's or a parameter's name on a node with these parameters */
function portLabel({ texts }: DrawnOp, id: string, params: Record<string, unknown>) {
  const slot = templateSlotOf(id);
  if (slot !== null) return templateSlotWord(params, slot);
  return (texts.ports[id] ?? texts.params[id])?.label;
}

function drawnPort(
  port: PortLike & { id: string },
  label: string,
  words: DrawingWords,
  wired: boolean
): DrawnPort {
  return {
    id: port.id,
    label,
    type: port.type,
    words: words.typeWords(port.type, port.items),
    ...(port.items ? { items: port.items } : {}),
    ...(takesListWhole(port) ? { whole: true } : {}),
    ...(wired ? { wired } : {}),
  };
}

/** A bytes literal in hex, with some in it */
export const isHexValue = (value: unknown): boolean =>
  typeof value === 'object' && !!value && 'hex' in value && !!value.hex;

/**
 * An op's node: its ports, those of `wired`, and the parameters set to something else than usual,
 * with the one that says what it does.
 * `carried`: what its outputs give in a graph, by port
 */
export function opNode(
  id: string,
  op: DrawnOp,
  words: DrawingWords,
  set: Record<string, unknown> = {},
  wired: ReadonlySet<string> | null = null,
  carried: Readonly<Record<string, string>> = {}
): DrawnNode {
  const { texts } = op;
  const spec = nodeSpec(op.spec, set);
  const isWired = (port: string) => !!wired?.has(port);
  const pick = <P extends { id: string }>(ports: P[], most: number) =>
    ports.length <= most ? ports : ports.filter((p, i) => (wired ? isWired(p.id) : i < 2));
  const visible = spec.outputs.filter(
    // An output that isn't listed shows when the example wires it
    p => isWired(p.id) || (!p.internal && paramShown(spec, p, set))
  );
  const inputs = pick(spec.inputs, INPUTS_SHOWN);
  const outputs = pick(visible, OUTPUTS_SHOWN);
  const hidden = [
    spec.inputs.length > inputs.length &&
      fill(words.moreInputs, { count: spec.inputs.length - inputs.length }),
    visible.length > outputs.length &&
      fill(words.moreOutputs, { count: visible.length - outputs.length }),
  ].filter(Boolean);
  return {
    id,
    kind: 'op',
    title: texts.title,
    category: spec.category,
    ...(op.address ? { address: op.address } : {}),
    inputs: inputs.map(p => drawnPort(p, portLabel(op, p.id, set), words, isWired(p.id))),
    params: spec.params.flatMap((p): DrawnParam[] => {
      const label = texts.params[p.id].label;
      if (p.port && isWired(p.id)) return [{ id: p.id, label, port: p.port.type }];
      const value = set[p.id] ?? defaultParam(p);
      const says = wired !== null && SAYS_WHAT.includes(p.id);
      if (p.internal || (!says && isDefaultValue(p, value))) return [];
      const hex = isHexValue(value) ? { hex: true } : {};
      return [{ id: p.id, label, value: words.paramValue(op, p, value), ...hex }];
    }),
    outputs: outputs.map(p =>
      drawnPort(
        { ...p, type: carried[p.id] ?? p.type },
        portLabel(op, p.id, set),
        words,
        isWired(p.id)
      )
    ),
    ...(hidden.length ? { more: hidden.join(', ') } : {}),
  };
}

/** An op alone, with its ports */
export function opDrawing(op: DrawnOp, words: DrawingWords): Drawing {
  return { tool: 'bitsmixer', nodes: [opNode(op.spec.id, op, words)], wires: [] };
}

type ExampleInput = Extract<OpExample['graph']['nodes'][string], { type: 'input' }>['value'];

type ExampleItem = { text: string } | { hex: string };
/** A number's text, and its width in words when that was chosen */
export type DrawnNumber = Pick<DrawnValue, 'text' | 'note'>;
type ReadNumber = (hex: string) => DrawnNumber;

/**
 * A value as the app shows one of its type: a number, a true or false and an image, which an example
 * holds as the engine's bytes, as words, and any other as it's written
 */
function itemValue(
  type: string,
  item: ExampleItem,
  words: DrawingWords,
  readNumber: ReadNumber
): DrawnValue {
  if ('text' in item) return { form: 'text', text: item.text };
  if (type === 'image') return { form: 'text', text: words.imageText(item.hex) };
  if (type === 'number') return { form: 'text', ...readNumber(item.hex) };
  if (type === 'bool') return { form: 'text', text: item.hex === '00' ? 'false' : 'true' };
  return { form: 'hex', text: item.hex };
}

function listValue(
  { type, items }: Extract<ExampleInput, { list: unknown }>['list'],
  words: DrawingWords,
  readNumber: ReadNumber
): DrawnValue {
  if (!items.length) return { form: 'text', text: '', note: words.emptyList };
  const values = items.map(item => itemValue(type, item, words, readNumber));
  const [{ note }] = values;
  return {
    form: values.some(({ form }) => form === 'hex') ? 'hex' : 'text',
    text: values.map(({ text }) => text).join('\n'),
    // A width that they all have is said once
    ...(note && values.every(value => value.note === note) ? { note } : {}),
  };
}

const inputType = (value: ExampleInput): string =>
  'list' in value ? listOf(value.list.type) : (value.valueType ?? 'bytes');

/**
 * What each op of an example gives, by its node and output: an output that follows an input (Last's
 * item, Reverse's list) has the type that reaches it through the ops before it, and an op that runs
 * once per item gives lists
 */
function carriedTypes(
  { graph }: OpExample,
  wires: readonly DrawnWire[],
  opOf: (id: string) => DrawnOp
): (node: string) => Readonly<Record<string, string>> {
  const known = new Map<string, Record<string, string>>();
  const outputsOf = (id: string): Record<string, string> => {
    const found = known.get(id);
    if (found) return found;
    const node = graph.nodes[id];
    if (node.type === 'input') return { out: inputType(node.value) };
    // Until it's known, so that a loop of wires ends
    known.set(id, {});
    const spec = nodeSpec(opOf(node.op).spec, node.params ?? {});
    const inputs = Object.fromEntries(
      wires
        .filter(({ to }) => to.node === id)
        .map(({ from, to }) => [to.port, outputsOf(from.node)[from.port]])
    );
    const types = typing(spec, inputs, node.params ?? {});
    const outputs = types.ok ? types.outputs : {};
    known.set(id, outputs);
    return outputs;
  };
  return outputsOf;
}

/**
 * An example's graph: its inputs with their values, its ops, and a node for each result it
 * expects, which is named by the example's step. `readNumber` reads a number value's bytes, as the
 * engine has them
 */
export function exampleDrawing(
  example: OpExample,
  opOf: (id: string) => DrawnOp,
  words: DrawingWords,
  readNumber: ReadNumber
): Drawing {
  const wires = exampleWires(example);
  const typesOf = carriedTypes(example, wires, opOf);
  const results = example.steps.map((step, i) => {
    const node = example.graph.nodes[step.request.node];
    const spec = node.type === 'op' ? opOf(node.op).spec : null;
    const port = step.request.port ?? spec?.outputs[0].id ?? 'out';
    const type =
      typesOf(step.request.node)[port] ?? spec?.outputs.find(p => p.id === port)?.type ?? 'bytes';
    const id = `result${i + 1}`;
    wires.push({ from: { node: step.request.node, port }, to: { node: id, port: 'in' } });
    return { id, step, type };
  });

  const nodes = Object.entries(example.graph.nodes).map(([id, node]): DrawnNode => {
    if (node.type === 'op') {
      const wired = wires.flatMap(w => [
        ...(w.from.node === id ? [w.from.port] : []),
        ...(w.to.node === id ? [w.to.port] : []),
      ]);
      return opNode(id, opOf(node.op), words, node.params, new Set(wired), typesOf(id));
    }
    const type = inputType(node.value);
    const value =
      'list' in node.value
        ? listValue(node.value.list, words, readNumber)
        : itemValue(type, node.value, words, readNumber);
    // An input is named by what it's wired to, as people name theirs
    const to = wires.find(w => w.from.node === id)?.to;
    const target = to && example.graph.nodes[to.node];
    const title =
      to && target?.type === 'op'
        ? (templateSlotOf(to.port) ?? portLabel(opOf(target.op), to.port, {}))
        : undefined;
    return {
      id,
      kind: 'input',
      title: title ?? words.input,
      category: 'input',
      inputs: [],
      params: [],
      outputs: [{ id: 'out', label: '', type, words: words.typeWords(type), wired: true }],
      value,
    };
  });

  for (const { id, step, type } of results) {
    const { expect } = step;
    nodes.push({
      id,
      kind: 'result',
      title: step.name,
      category: 'monitor',
      inputs: [{ id: 'in', label: '', type, words: words.typeWords(type), wired: true }],
      params: [],
      outputs: [],
      ...(expect.outcome === 'error'
        ? { error: words.errorWords(expect.error, expect.errorValues ?? {}) }
        : 'list' in expect
          ? { value: listValue(expect.list, words, readNumber) }
          : { value: itemValue(type, expect.out, words, readNumber) }),
    });
  }
  return { tool: 'bitsmixer', nodes, wires };
}

/**
 * An op's example as a BitsMixer document: its inputs, its ops and a monitor on each result, where
 * the drawing has them, spaced for the app's own nodes. *Open in BitsMixer* opens it.
 */
import { createManifest } from '../format/bitsmixer/new-document';
import type { ManifestDoc } from '../format/bitsmixer/schema';
import { exampleInputProblem, listInputText } from '../tools/bitsmixer/example-input';
import { numberValueText, readNumber } from '../tools/bitsmixer/number-value';
import {
  paramShown,
  type OpExample,
  type OpPort,
  type OpSpec,
  type OpTexts,
} from '../tools/bitsmixer/op-spec';
import { isDefaultValue } from '../tools/bitsmixer/projection/op-defaults';
import { DECODE_TEXT } from '../tools/bitsmixer/projection/converters';
import { fakeFieldsSize } from '../tools/bitsmixer/projection/fake-fields';
import { nodeSpec, TEMPLATE_OP } from '../tools/bitsmixer/projection/template';
import { hexToBytes } from '../utils/hex';
import { exampleWires, type Drawing, type DrawnOp, type DrawnWire, type PortRef } from './drawing';
import { layoutGraph, type Lane, type NodeSize } from './drawing-layout';

type GraphNode = OpExample['graph']['nodes'][string];
type Json = Record<string, unknown>;

/** About what the app's nodes take: their size follows their values, which aren't known here */
const APP = { header: 24, row: 28, strip: 42, gap: { x: 90, y: 40 } };
/** A parameter's row by its control; a key of more than 16 bytes takes a second line */
const PARAM = {
  row: 34,
  text: 36,
  bytes: 44,
  longBytes: 70,
  number: 58,
  datePattern: 70,
  more: 23,
};
/** A view's value is never lower than this */
const MONITOR_LEAST = 160;
/** A Tree view's, and the header and the list's line above it */
const TREE = { least: 200, frame: 59 };
const VALUE = { least: 96, most: 320, line: 20, width: 440, frame: 24 };
/** An Image view's, which draws a small picture enlarged */
const IMAGE_VIEW = { width: 360, height: 260 };
const OP_WIDTH = 300;
/** The Template node has a width of its own */
const TEMPLATE_WIDTH = 460;
/** What a field takes beside its label, at its narrowest */
const FIELD = { bytes: 330, text: 300 };

const heightOfText = (text: string) => {
  const lines = text.split('\n').reduce((n, line) => n + 1 + Math.floor(line.length / 50), 0);
  return Math.min(VALUE.most, Math.max(VALUE.least, lines * VALUE.line + 56));
};

/** Whether the parameters under *More options* say something: one of them isn't at its default */
const tellsMore = (spec: OpSpec, params: Json) =>
  spec.params.some(
    p =>
      p.advanced &&
      p.id in params &&
      !isDefaultValue(p, params[p.id]) &&
      paramShown(spec, p, params)
  );

/** A label's width: a capital or a digit takes more than a small letter */
const textWidth = (text: string) => text.length * 7.2 + (text.match(/[A-Z0-9]/g)?.length ?? 0) * 2;

type Param = OpSpec['params'][number];

function paramSize(param: Param, value: unknown, texts: OpTexts) {
  const { label = '', values = {} } = texts.params[param.id] ?? {};
  const name = textWidth(label);
  // A button shows what is before the parenthesis (param-row.tsx, `valueTexts`)
  const buttons = (param.values ?? []).map(v => textWidth(values[v]?.split(' (')[0] ?? '') + 20);
  switch (param.control) {
    case 'segmented':
      return { width: name + buttons.reduce((sum, w) => sum + w, 50), height: PARAM.row };
    case 'channels':
      return { width: name + 143, height: PARAM.row };
    case 'choice':
      return { width: name + textWidth(values[String(value)] ?? '') + 90, height: PARAM.row };
    case 'bytes': {
      const hex = (value as { hex?: string } | undefined)?.hex ?? '';
      return { width: name + FIELD.bytes, height: hex.length > 32 ? PARAM.longBytes : PARAM.bytes };
    }
    case 'text':
    case 'regex':
      return { width: name + FIELD.text, height: PARAM.text };
    case 'datePattern':
      return { width: name + FIELD.bytes, height: PARAM.datePattern };
    case 'number':
      return { width: OP_WIDTH, height: PARAM.number };
    case 'fakeFields':
      return fakeFieldsSize(String(value));
    default:
      return { width: OP_WIDTH, height: PARAM.row };
  }
}

function opSize({ spec, texts }: DrawnOp, params: Json): NodeSize {
  const more = tellsMore(spec, params);
  const shown = spec.params.filter(p => !p.internal && paramShown(spec, p, params));
  const rows = shown
    .filter(p => !p.advanced || more)
    .map(p => paramSize(p, params[p.id] ?? p.default, texts));
  const outputs = spec.outputs.filter(p => !p.internal && paramShown(spec, p, params));
  const inputs = APP.header + spec.inputs.slice(0, 4).length * APP.row;
  const body =
    inputs +
    rows.reduce((sum, row) => sum + row.height, 0) +
    (shown.some(p => p.advanced) ? PARAM.more : 0) +
    14;
  return {
    width:
      spec.id === TEMPLATE_OP
        ? TEMPLATE_WIDTH
        : Math.round(Math.max(OP_WIDTH, ...rows.map(row => row.width))),
    height: body + outputs.length * APP.strip,
    portY: (port, side) => {
      if (side === 'out')
        return (
          body +
          (Math.max(
            0,
            outputs.findIndex(p => p.id === port)
          ) +
            0.5) *
            APP.strip
        );
      const input = spec.inputs.findIndex(p => p.id === port);
      return input < 0 ? inputs : APP.header + (input + 0.5) * APP.row;
    },
  };
}

const valueSize = (height: number, frame = VALUE.frame): NodeSize => ({
  width: VALUE.width,
  height: height + frame,
  portY: () => height / 2,
});

/** A List node: its type and, for numbers, how they are read stand above its items */
function listSize(type: string, text: string): NodeSize {
  const rows = type === 'number' ? 4 : 1;
  const lines = Math.min(12, Math.max(3, text.split('\n').length));
  const body = APP.header + rows * PARAM.row + lines * VALUE.line + 10;
  return {
    width: VALUE.width,
    height: body + APP.strip,
    portY: () => body + APP.strip / 2,
  };
}

const DOT: NodeSize = { width: 32, height: 32, portY: () => 16 };

/**
 * The wires with a Reroute in each column of nodes they pass, as a wire between two nodes would go
 * behind the ones there; wires of one output share theirs. `add` makes one, which may stand
 * anywhere up to the column's right edge
 */
function aroundNodes(
  wires: readonly DrawnWire[],
  lanes: ReadonlyMap<number, readonly Lane[]>,
  add: (id: string, right: number) => void
): DrawnWire[] {
  const made = new Map<string, string>();
  const links: DrawnWire[] = [];
  wires.forEach(({ from, to }, i) => {
    let at = from;
    for (const lane of lanes.get(i) ?? []) {
      if (lane.own) continue;
      const passed = `${at.node}.${at.port}`;
      let id = made.get(passed);
      if (id === undefined) {
        id = `reroute${made.size + 1}`;
        made.set(passed, id);
        add(id, lane.right);
        links.push({ from: at, to: { node: id, port: 'in' } });
      }
      at = { node: id, port: 'out' };
    }
    links.push({ from: at, to });
  });
  return links;
}

/** A port that tells text from bytes: a text given to it needs Decode text */
const tellsText = (port: Pick<OpPort, 'type' | 'accepts'> | undefined) =>
  port !== undefined && port.type !== 'text' && !!port.accepts?.includes('text');

export function exampleDocument(
  title: string,
  example: OpExample,
  drawing: Drawing,
  opOf: (id: string) => DrawnOp
): ManifestDoc {
  const { nodes } = example.graph;
  /** Whether a text given here has to be one: an Input node gives bytes */
  const needsText = (to: PortRef) => {
    const node = nodes[to.node] as GraphNode | undefined;
    if (node?.type !== 'op') return false;
    const spec = nodeSpec(opOf(node.op).spec, node.params ?? {});
    const port =
      spec.inputs.find(p => p.id === to.port) ?? spec.params.find(p => p.id === to.port)?.port;
    // An output that follows the input is text or bytes as it is
    return tellsText(port) || spec.outputs.some(o => o.typeOf === to.port);
  };

  const sizes = new Map<string, NodeSize>();
  const made = new Map<string, Json>();
  const sources: Json[] = [];
  const addSource = (node: string, form: string, value: unknown) => {
    const id = `src-${node}`;
    sources.push({ id, kind: 'data', kindVersion: 1, mode: 'inline', form, value });
    return id;
  };
  const add = (id: string, node: Json, size: NodeSize) => {
    made.set(id, node);
    sizes.set(id, size);
  };

  const wires = exampleWires(example);
  for (const drawn of drawing.nodes) {
    const { id } = drawn;
    const node = nodes[id] as GraphNode | undefined;
    if (drawn.kind === 'result') {
      const text = heightOfText(drawn.value?.text ?? drawn.error ?? '');
      // A Tree view shows all the items of a list, where the others show one at a time
      if (drawn.inputs.some(port => port.type.startsWith('list'))) {
        const height = Math.max(TREE.least, text);
        add(
          id,
          {
            type: 'monitor',
            monitorType: 'tree',
            kindVersion: 1,
            width: VALUE.width,
            height,
            name: drawn.title,
          },
          valueSize(height, TREE.frame)
        );
        continue;
      }
      if (drawn.inputs.some(port => port.type === 'image')) {
        const { width, height } = IMAGE_VIEW;
        add(
          id,
          {
            type: 'monitor',
            monitorType: 'image',
            kindVersion: 1,
            width,
            height,
            name: drawn.title,
          },
          { ...valueSize(height), width }
        );
        continue;
      }
      const height = Math.max(MONITOR_LEAST, text);
      const monitorType = drawn.value?.form === 'hex' ? 'hex' : 'text';
      const width = monitorType === 'hex' ? 600 : VALUE.width;
      add(
        id,
        { type: 'monitor', monitorType, width, height, name: drawn.title },
        { ...valueSize(height), width }
      );
      continue;
    }
    if (node?.type === 'op') {
      const params = node.params ?? {};
      const op = opOf(node.op);
      add(
        id,
        {
          type: 'op',
          op: node.op,
          opVersion: node.opVersion,
          params,
          forms: {},
          ...(tellsMore(op.spec, params) ? { advanced: true } : {}),
        },
        opSize(op, params)
      );
      continue;
    }
    if (!node) throw new Error(`the drawing has a node "${id}" that the example hasn't`);
    const { value } = node;
    const problem = exampleInputProblem(value);
    if (problem) throw new Error(`"${example.id}": the input ${id}: ${problem}`);
    const name = drawn.title;
    if ('list' in value) {
      const text = listInputText(value.list);
      add(
        id,
        {
          type: 'listInput',
          source: addSource(id, 'text', text),
          itemType: value.list.type,
          width: VALUE.width,
          name,
        },
        listSize(value.list.type, text)
      );
      continue;
    }
    if (value.valueType === 'number' && 'hex' in value) {
      const number = readNumber(hexToBytes(value.hex));
      add(
        id,
        {
          type: 'numberInput',
          text: numberValueText(hexToBytes(value.hex)),
          ...(number?.kind === 'integer'
            ? {
                bits: number.width,
                signed: number.signed,
                ...(number.widthChosen ? { widthChosen: true } : {}),
              }
            : { bits: 64, signed: true }),
          name,
        },
        valueSize(150)
      );
      continue;
    }
    const [form, text] = 'hex' in value ? ['hex', value.hex] : ['text', value.text];
    const height = heightOfText(text);
    add(
      id,
      { type: 'input', source: addSource(id, form, text), width: VALUE.width, height, name },
      valueSize(height)
    );
    if (value.valueType !== 'text') continue;
    const feeds = wires.filter(w => w.from.node === id);
    if (!feeds.some(w => needsText(w.to))) continue;
    const decode = `${id}Text`;
    const op = opOf(DECODE_TEXT);
    const { spec } = op;
    add(
      decode,
      { type: 'op', op: DECODE_TEXT, opVersion: spec.version, params: {}, forms: {} },
      opSize(op, {})
    );
    for (const wire of feeds) wire.from = { node: decode, port: spec.outputs[0].id };
    wires.push({
      from: { node: id, port: 'out' },
      to: { node: decode, port: spec.inputs[0].id },
    });
  }
  const results = new Set(drawing.nodes.filter(n => n.kind === 'result').map(n => n.id));
  wires.push(...drawing.wires.filter(w => results.has(w.to.node)));

  const layout = (links: readonly DrawnWire[]) =>
    layoutGraph([...made.keys()], links, id => sizes.get(id) as NodeSize, APP.gap);
  const reroutes = new Map<string, number>();
  const edges = aroundNodes(wires, layout(wires).lanes, (id, right) => {
    reroutes.set(id, right);
    add(id, { type: 'reroute' }, DOT);
  });
  const { places } = layout(edges);
  const heightOf = ({ node, port }: PortRef, side: 'in' | 'out') =>
    (places.get(node)?.y ?? 0) + (sizes.get(node)?.portY(port, side) ?? 0);
  for (const [id, right] of reroutes) {
    const place = places.get(id);
    const before = edges.find(w => w.to.node === id);
    const after = edges.find(w => w.from.node === id);
    if (!place || !before || !after) continue;
    // The flatter of its two wires is the one that goes along the column's nodes
    const y = place.y + DOT.height / 2;
    const rise = Math.abs(heightOf(before.from, 'out') - y);
    if (rise < Math.abs(heightOf(after.to, 'in') - y)) place.x = right - DOT.width;
  }
  const manifest = createManifest('doc-example');
  return {
    ...manifest,
    sheets: [
      {
        ...manifest.sheets[0],
        displayName: title,
        nodes: [...made].map(([id, node]) => ({ id, ...places.get(id), ...node })),
        edges,
      },
    ],
    sources,
  } as unknown as ManifestDoc;
}

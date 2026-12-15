/**
 * An op's example as a BitsMixer document: its inputs, its ops and a monitor on each result, where
 * the drawing has them, spaced for the app's own nodes. *Open in BitsMixer* opens it.
 */
import { createManifest } from '../format/bitsmixer/new-document';
import type { ManifestDoc } from '../format/bitsmixer/schema';
import { exampleInputProblem, listInputText } from '../tools/bitsmixer/example-input';
import { numberValueText, readNumber } from '../tools/bitsmixer/number-value';
import { paramShown, type OpExample, type OpPort, type OpSpec } from '../tools/bitsmixer/op-spec';
import { isDefaultValue } from '../tools/bitsmixer/projection/op-defaults';
import { DECODE_TEXT } from '../tools/bitsmixer/projection/converters';
import { nodeSpec } from '../tools/bitsmixer/projection/template';
import { hexToBytes } from '../utils/hex';
import { exampleWires, type Drawing, type DrawnWire, type PortRef } from './drawing';
import { layoutGraph, type Lane, type NodeSize } from './drawing-layout';

type GraphNode = OpExample['graph']['nodes'][string];
type Json = Record<string, unknown>;

/** About what the app's nodes take: their size follows their values, which aren't known here */
const APP = { header: 24, row: 28, param: 34, strip: 42, gap: { x: 90, y: 40 } };
/** A view's value is never lower than this */
const MONITOR_LEAST = 160;
const VALUE = { least: 96, most: 320, line: 20, width: 440, frame: 24 };
const OP_WIDTH = 320;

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

function opSize(spec: OpSpec, params: Json): NodeSize {
  const more = tellsMore(spec, params);
  const rows = spec.params.filter(
    p => (!p.advanced || more) && !p.internal && paramShown(spec, p, params)
  );
  const outputs = spec.outputs.filter(p => !p.internal && paramShown(spec, p, params));
  const inputs = APP.header + spec.inputs.slice(0, 4).length * APP.row;
  const body = inputs + rows.length * APP.param + 10;
  return {
    width: OP_WIDTH,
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

const valueSize = (height: number): NodeSize => ({
  width: VALUE.width,
  height: height + VALUE.frame,
  portY: () => height / 2,
});

/** A List node: its type and, for numbers, how they are read stand above its items */
function listSize(type: string, text: string): NodeSize {
  const rows = type === 'number' ? 4 : 1;
  const lines = Math.min(12, Math.max(3, text.split('\n').length));
  const body = APP.header + rows * APP.param + lines * VALUE.line + 10;
  return {
    width: VALUE.width,
    height: body + APP.strip,
    portY: () => body + APP.strip / 2,
  };
}

/** A Reroute is a dot */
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
  specOf: (id: string) => OpSpec
): ManifestDoc {
  const { nodes } = example.graph;
  /** Whether a text given here has to be one: an Input node gives bytes */
  const needsText = (to: PortRef) => {
    const node = nodes[to.node] as GraphNode | undefined;
    if (node?.type !== 'op') return false;
    const spec = nodeSpec(specOf(node.op), node.params ?? {});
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
      const height = Math.max(MONITOR_LEAST, heightOfText(drawn.value?.text ?? drawn.error ?? ''));
      // A Tree view shows all the items of a list, where the others show one at a time
      if (drawn.inputs.some(port => port.type.startsWith('list'))) {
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
          valueSize(height)
        );
        continue;
      }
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
      const spec = specOf(node.op);
      add(
        id,
        {
          type: 'op',
          op: node.op,
          opVersion: node.opVersion,
          params,
          forms: {},
          ...(tellsMore(spec, params) ? { advanced: true } : {}),
        },
        opSize(spec, params)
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
        valueSize(120)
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
    const spec = specOf(DECODE_TEXT);
    add(
      decode,
      { type: 'op', op: DECODE_TEXT, opVersion: spec.version, params: {}, forms: {} },
      opSize(spec, {})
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

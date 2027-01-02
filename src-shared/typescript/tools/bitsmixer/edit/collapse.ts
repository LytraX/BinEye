/**
 * Collapse and Expand (bitsmixer-chains.md 1.6): a selection of a sheet into a new chain's
 * definition with an instance in its place, and an instance back into its definition's nodes. Pure:
 * the page applies the result (open-chain.ts), the tests run it on sheets of their own.
 *
 * **Collapse:**
 * - the selected nodes move into the definition, at their positions relative to each other; File
 *   nodes, and a definition's own Chain inputs and outputs, stay where they are;
 * - each outside port wired into the selection is one Chain input (a source feeding three selected
 *   inputs is one Chain input fanning out), typed as the wire and named after the source's port (a
 *   named input's, by its name); a wire into a parameter's port is a Chain input wired to that port
 *   inside; one that brings a list whose items the chain takes one at a time is typed as an item, and
 *   so is what comes out (per-item.ts);
 * - each selected port wired out of the selection is one Chain output, named after a named view that
 *   shows its value, else after the port;
 * - a frame whose nodes all move goes with them, the others stay; an Input that becomes a Chain
 *   input is still in its frame;
 * - a converter chip stays with its receiver: inside for a wire in, outside for a wire out; each
 *   end keeps its socket (side or twin);
 * - refused in words, with nothing changed: a wire that leaves the selection and comes back through
 *   an outside node, a selection of only File nodes, monitors or reroutes, a promoted parameter's
 *   target (inside a definition), a wire whose type no chain port takes.
 *
 * **Expand:** the instance's place takes its definition's nodes under new ids, the definition's top
 * left on the instance's; each Chain input dissolves as a reroute does (the wire into the instance
 * reaches every inner receiver), each Chain output the other way; promoted values go into their
 * targets, a wire into a promoted parameter into each target's port; an unwired Chain input with a
 * default becomes the node that holds it (an Input, a Number input, a List input), under the port's
 * name when someone gave it one, in the frames the port was in. A name the sheet has gets a number.
 * The definition's frames come with its nodes, and a frame that had the instance grows around them.
 * One level: nested instances stay instances.
 */
import type { ChainDoc, ChainInputNodeDoc } from '@shared/format/bitsmixer/schema';
import { numberConstantText, numberConstantValue } from '@shared/format/bitsmixer/chain-constants';
import type { BmParam } from '@shared/tools/bitsmixer/client/types';
import {
  convertedType,
  converterOpFor,
  converterOutput,
  DECODE_IMAGE,
  DECODE_TEXT,
  ENCODE_TEXT,
  FORMAT_JSON,
  PIXELS_TO_BYTES,
} from '@shared/tools/bitsmixer/projection/converters';
import type { FlowSheet } from '@shared/tools/bitsmixer/projection/ports';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import { CHAIN_PORT_TYPES } from '@shared/tools/bitsmixer/op-spec';
import type {
  BmEdge,
  BmUiNode,
  ChainBoundaryNode,
  ChainNode,
  ConverterOp,
  InputNode,
  ListInputNode,
  NumberInputNode,
  ListItemType,
} from '@shared/tools/bitsmixer/projection/sheet';
import { givenName, storedName } from '@shared/tools/bitsmixer/projection/node-names';
import { cleanName, nameProblem, namesOf, numberedName } from '@shared/utils/names';
import { DEFAULT_MARGIN, findFreeNear, type Rect } from '@shared/domain/placement';
import {
  framesOfNodes,
  framesWithParts,
  inPlaceOf,
  nextFrameId,
  nodesInFrame,
} from '@shared/domain/frames';
import type { SheetFrame } from '@shared/format/common/frames';
import { wiredAt, type Wired } from '@shared/tools/bitsmixer/param-rows';
import { estimatedSize } from '@shared/tools/bitsmixer/edit/node-sizes';
import { itemPorts } from '@shared/tools/bitsmixer/edit/per-item';
import { adaptedInteger } from '@shared/tools/bitsmixer/projection/number-input';

export interface PortRef {
  node: string;
  port: string;
}

export interface CollapseSheet {
  nodes: BmUiNode[];
  edges: BmEdge[];
  frames: readonly SheetFrame[];
}

/** Why a Collapse or an Expand is refused: an i18n key and its values */
export interface CollapseRefusal {
  key: `tools.bitsmixer.collapse.refused.${string}`;
  values: Record<string, string | number>;
}

/** The type of what a newer BinEye's node gives, or takes: this build can't tell which it is */
export const UNKNOWN = 'unknown';

/** What Collapse asks of the sheet's rules (ports.ts, node-look.ts give the page's) */
export interface CollapseEnv {
  /** The type a node's output gives (through reroutes), `UNKNOWN` when this build can't tell */
  outputTypeOf(sheet: FlowSheet, from: PortRef): string;
  /** The type an input port of a node takes; undefined for a port this build doesn't know */
  portTypeOf(node: BmUiNode, port: string): string | undefined;
  /** A type in words, for a refusal */
  typeWords(type: string): string;
  /** An output port's label: what a Chain input or output made from it is named */
  portLabel(node: BmUiNode, port: string): string;
  /** A node's title, in words */
  nodeTitle(node: BmUiNode): string;
  /** The new chain's definition from its sheet (pure: its hash, its card) */
  define(inner: CollapseSheet): ChainDoc;
  /** The instance's id on the sheet */
  instanceId: string;
  /**
   * The nodes of the definition shown that a promoted parameter targets: they can't leave it, as
   * a promoted value can't reach into another chain. Empty on a tab
   */
  promoted?: ReadonlyMap<string, string>;
  sizeOf?: (node: BmUiNode, wired: Wired) => Pick<Rect, 'width' | 'height'>;
  /** The whole sheet is copied: a frame goes too when any of its nodes does */
  wholeSheet?: boolean;
  infer?: {
    /** Null leaves a source in place for the definition's usual validation. */
    inputValue: (
      node: InputNode | NumberInputNode | ListInputNode
    ) => ChainInputNodeDoc['default'] | null;
    outputPorts: (node: BmUiNode) => readonly string[];
  };
}

export interface Collapsed {
  /** The new chain's definition */
  definition: ChainDoc;
  /** Its sheet: the moved nodes, its Chain inputs and outputs, its wires, the frames that moved */
  inner: CollapseSheet;
  /** The sheet after: the instance in the selection's place, its wires the crossing ones */
  outer: CollapseSheet;
  /** The instance */
  instance: ChainNode;
  /** The moved nodes' ids */
  moved: string[];
  omitted: string[];
}

/** Kinds that stay outside: their wires cross in (what's the document's; a definition's own ports) */
const STAY_KINDS = new Set<BmUiNode['kind']>([
  'file',
  'secret',
  'variables',
  'request.http',
  'chainInput',
  'chainOutput',
]);
/** A Number linked to a document does too: a chain reads none */
const stays = (node: BmUiNode) =>
  STAY_KINDS.has(node.kind) || (node.kind === 'input.number' && !!node.link);
/** Kinds a selection needs one of: the others only show or bend a value */
const COMPUTES = new Set<BmUiNode['kind']>([
  'op',
  'chain',
  'input',
  'input.number',
  'input.list',
  'monitor.report',
  'opaque',
]);

/** The types a chain's port may declare (1.1): no `any` */
const PORT_TYPES = new Set<string>(CHAIN_PORT_TYPES);

/** The type each converter takes */
const CONVERTER_TAKES: Readonly<Record<string, string | undefined>> = {
  [DECODE_TEXT]: 'bytes',
  [ENCODE_TEXT]: 'text',
  [FORMAT_JSON]: 'record',
  [PIXELS_TO_BYTES]: 'image',
  [DECODE_IMAGE]: 'bytes',
} satisfies Record<ConverterOp, string>;

const keyOf = (p: PortRef) => `${p.node}\u0000${p.port}`;

/** Follow reroutes to find whether a port feeds a node that computes with its value. */
function feedsComputation(
  from: PortRef,
  wires: ReadonlyMap<string, PortRef[]>,
  byId: ReadonlyMap<string, BmUiNode>
): boolean {
  const pending = [from];
  const seen = new Set<string>();
  while (pending.length) {
    const port = pending.pop();
    if (!port) break;
    const key = keyOf(port);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const to of wires.get(key) ?? []) {
      const kind = byId.get(to.node)?.kind;
      if (kind === 'reroute') pending.push({ node: to.node, port: 'out' });
      else if (kind && COMPUTES.has(kind)) return true;
    }
  }
  return false;
}

/**
 * Keep a boundary on its own side of its wired nodes. Sweep down the column until its bounds,
 * including the canvas gap, are clear of the moved nodes and any boundaries already placed.
 */
function placePort(
  port: ChainBoundaryNode,
  neighbors: readonly Rect[],
  occupied: Rect[],
  anchor: { x: number; y: number }
): ChainBoundaryNode {
  // Leave room to unfold the values on inferred inputs that carry a constant.
  const size = estimatedSize(port, {
    valuesOpen: port.kind === 'chainInput' && !!(port.raw.default || port.raw.test),
  });
  const gap = DEFAULT_MARGIN;
  const input = port.kind === 'chainInput';
  const preferred = neighbors.length
    ? {
        x: input
          ? Math.floor(Math.min(...neighbors.map(n => n.x)) - size.width - gap)
          : Math.ceil(Math.max(...neighbors.map(n => n.x + n.width)) + gap),
        y: Math.round(Math.min(...neighbors.map(n => n.y))),
      }
    : anchor;
  const at = findFreeNear(size, occupied, preferred, { direction: 'down' });
  occupied.push({ ...size, ...at });
  return { ...port, ...at, raw: { ...port.raw, ...at } } as ChainBoundaryNode;
}

function refusal(code: string, values: CollapseRefusal['values'] = {}): CollapseRefusal {
  return { key: `tools.bitsmixer.collapse.refused.${code}`, values };
}

/** A wire's end with only its own socket kept */
function end(edge: BmEdge, side: 'from' | 'to'): { fromTwin?: true } | { toTwin?: true } {
  if (side === 'from') return edge.fromTwin ? { fromTwin: true } : {};
  return edge.toTwin ? { toTwin: true } : {};
}

/**
 * The first outside node a wire reaches from the selection and comes back from into it: the
 * selected node it left at and the outside node it came back through. Null when none does
 */
function wireComesBack(
  edges: readonly BmEdge[],
  inside: ReadonlySet<string>
): { left: string; back: string } | null {
  const outOf = new Map<string, string[]>();
  for (const e of edges) {
    const list = outOf.get(e.from.node);
    if (list) list.push(e.to.node);
    else outOf.set(e.from.node, [e.to.node]);
  }
  for (const start of inside) {
    // Outside nodes reached from `start` through outside nodes only
    const seen = new Set<string>();
    const queue = (outOf.get(start) ?? []).filter(n => !inside.has(n));
    for (const n of queue) seen.add(n);
    while (queue.length) {
      const node = queue.shift() as string;
      for (const next of outOf.get(node) ?? []) {
        if (inside.has(next)) return { left: start, back: node };
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
  }
  return null;
}

/** The views that show one value whole: what such a one is called, its value is */
const SHOWS_VALUE = new Set<BmUiNode['kind']>([
  'monitor.hex',
  'monitor.text',
  'monitor.tree',
  'monitor.entropy',
  'monitor.image',
]);

/** The name of the first named view that shows a port's value, through any reroutes */
function viewName(
  edges: readonly BmEdge[],
  nodes: ReadonlyMap<string, BmUiNode>,
  from: PortRef
): string | undefined {
  const seen = new Set<string>();
  const ports = [from];
  for (const port of ports) {
    for (const edge of edges) {
      if (edge.from.node !== port.node || edge.from.port !== port.port) continue;
      const to = nodes.get(edge.to.node);
      if (!to || seen.has(to.id)) continue;
      seen.add(to.id);
      const name = SHOWS_VALUE.has(to.kind) ? givenName(to) : undefined;
      if (name) return name;
      if (to.kind === 'reroute') ports.push({ node: to.id, port: 'out' });
    }
  }
  return undefined;
}

/** An id of the form `<prefix><k>` none of `taken` has */
function freshId(prefix: string, taken: Set<string>): string {
  let k = 1;
  while (taken.has(`${prefix}${k}`)) k++;
  const id = `${prefix}${k}`;
  taken.add(id);
  return id;
}

/** The selection of a sheet collapsed into a new chain; a refusal changes nothing */
export function collapseSelection(
  sheet: CollapseSheet,
  selection: readonly string[],
  env: CollapseEnv
): Collapsed | { refusal: CollapseRefusal } {
  const byId = new Map(sheet.nodes.map(n => [n.id, n]));
  // The caller gives a free id: a taken one would make two nodes one
  if (byId.has(env.instanceId)) throw new Error(`The instance's id ${env.instanceId} is taken`);
  const chosen = selection.map(id => byId.get(id)).filter((n): n is BmUiNode => !!n && !stays(n));
  if (chosen.some(n => n.kind === 'monitor.save')) return { refusal: refusal('saveNode') };
  if (!chosen.some(n => COMPUTES.has(n.kind))) return { refusal: refusal('nothing') };
  const inside = new Set(chosen.map(n => n.id));
  for (const n of chosen) {
    const param = env.promoted?.get(n.id);
    if (param !== undefined)
      return { refusal: refusal('promoted', { node: env.nodeTitle(n), param }) };
  }
  const back = wireComesBack(sheet.edges, inside);
  if (back) {
    return {
      refusal: refusal('comesBack', {
        left: env.nodeTitle(byId.get(back.left) as BmUiNode),
        back: env.nodeTitle(byId.get(back.back) as BmUiNode),
      }),
    };
  }

  const taken = new Set(inside);
  const innerEdges: BmEdge[] = [];
  const outerEdges: BmEdge[] = [];
  const ins = new Map<string, ChainBoundaryNode>();
  const outs = new Map<string, ChainBoundaryNode>();
  const portNodes: ChainBoundaryNode[] = [];
  const omitted: string[] = [];
  const instanceId = env.instanceId;
  // Two ports of a side never share a name: "Input", "Input 2"
  const inNames: string[] = [];
  const outNames: string[] = [];

  /**
   * The types the readers of a port want, through reroutes: what tells the type of a value that
   * comes from a newer BinEye's node. `crosses` are its wires that go through the chain's port
   */
  const typesRead = (from: PortRef, crosses: (e: BmEdge) => boolean): string[] => {
    const types = new Set<string>();
    const seen = new Set<string>();
    const own = keyOf(from);
    // Each reroute's readers in its place, so the types come in the order of the wires
    const wires = sheet.edges.filter(e => keyOf(e.from) === own && crosses(e)).reverse();
    for (let e = wires.pop(); e; e = wires.pop()) {
      const to = byId.get(e.to.node);
      const converter = e.converter?.op;
      // A converter takes its op's own type, and gives the port another
      const type = converter ? CONVERTER_TAKES[converter] : to && env.portTypeOf(to, e.to.port);
      if (!converter && to?.kind === 'reroute') {
        if (seen.has(to.id)) continue;
        seen.add(to.id);
        wires.push(...sheet.edges.filter(x => x.from.node === to.id).reverse());
      } else if (type && PORT_TYPES.has(type)) types.add(type);
    }
    return [...types];
  };

  /** The newer BinEye's node that an output of unknown type starts at, behind a reroute or a First */
  const newerSource = (from: PortRef): BmUiNode | undefined => {
    const seen = new Set<string>();
    let id = from.node;
    for (;;) {
      const node = byId.get(id);
      if (!node || node.kind === 'opaque' || seen.has(node.id)) return node;
      seen.add(node.id);
      const wire = sheet.edges.find(
        e => e.to.node === node.id && env.outputTypeOf(sheet, e.from) === UNKNOWN
      );
      if (!wire) return node;
      id = wire.from.node;
    }
  };

  // Chain inputs: one per outside port wired in, in the order the wires come
  const boundary = (
    kind: 'chainInput' | 'chainOutput',
    from: PortRef,
    owner: BmUiNode,
    order: number,
    id = freshId('c', taken)
  ): ChainBoundaryNode | CollapseRefusal => {
    const input = kind === 'chainInput';
    let type = env.outputTypeOf(sheet, from);
    if (type === UNKNOWN) {
      const wanted = typesRead(from, e => inside.has(e.to.node) === input);
      if (wanted.length !== 1) {
        const values = {
          node: env.nodeTitle(newerSource(from) ?? owner),
          types: wanted.map(t => env.typeWords(t)).join(', '),
        };
        return refusal(wanted.length ? 'readersDiffer' : 'typeUnknown', values);
      }
      type = wanted[0];
    }
    if (!PORT_TYPES.has(type)) return refusal('type', { node: env.nodeTitle(owner) });
    const names = input ? inNames : outNames;
    const name = numberedName(
      (input ? undefined : viewName(sheet.edges, byId, from)) ?? env.portLabel(owner, from.port),
      names
    );
    names.push(name);
    const raw = {
      id,
      x: 0,
      y: 0,
      type: kind,
      port: `${input ? 'i' : 'o'}${order + 1}`,
      name,
      order,
      valueType: type as ChainInputNodeDoc['valueType'],
    };
    return { id, x: 0, y: 0, kind, raw } as ChainBoundaryNode;
  };

  for (const e of sheet.edges) {
    const fromIn = inside.has(e.from.node);
    const toIn = inside.has(e.to.node);
    if (fromIn && toIn) innerEdges.push(e);
    else if (!fromIn && !toIn) outerEdges.push(e);
    else if (toIn) {
      const key = keyOf(e.from);
      let port = ins.get(key);
      if (!port) {
        const made = boundary('chainInput', e.from, byId.get(e.from.node) as BmUiNode, ins.size);
        if ('key' in made) return { refusal: made };
        port = made;
        ins.set(key, port);
        portNodes.push(made);
        // The instance's port, wired from the outside source on the source's socket
        outerEdges.push({
          from: { ...e.from },
          to: { node: instanceId, port: made.raw.port },
          ...end(e, 'from'),
        });
      }
      // Inside: the Chain input into the receiver, the chip kept with the receiver
      // Each receiver's wire keeps both its sockets, so Expand gives them back as they were
      innerEdges.push({ ...e, from: { node: port.id, port: 'out' } });
    } else {
      const key = keyOf(e.from);
      let port = outs.get(key);
      if (!port) {
        const made = boundary('chainOutput', e.from, byId.get(e.from.node) as BmUiNode, outs.size);
        if ('key' in made) return { refusal: made };
        port = made;
        outs.set(key, port);
        portNodes.push(made);
        innerEdges.push({
          from: { ...e.from },
          to: { node: made.id, port: 'in' },
          ...end(e, 'from'),
        });
      }
      outerEdges.push({
        ...e,
        from: { node: instanceId, port: port.raw.port },
      });
    }
  }

  if (ins.size) {
    const types = itemPorts({ nodes: [...portNodes, ...chosen], edges: innerEdges });
    for (const port of portNodes) {
      const type = types.get(port.id);
      if (type) port.raw.valueType = type as ChainInputNodeDoc['valueType'];
    }
  }

  let innerNodes = chosen;
  if (env.infer && !ins.size && !outs.size) {
    const { inputValue, outputPorts } = env.infer;
    const wires = new Map<string, PortRef[]>();
    for (const { from, to } of innerEdges) {
      const key = keyOf(from);
      const receivers = wires.get(key);
      if (receivers) receivers.push(to);
      else wires.set(key, [to]);
    }
    let inputOrder = 0;
    innerNodes = [];
    for (const node of chosen) {
      const value =
        node.kind === 'input' || node.kind === 'input.number' || node.kind === 'input.list'
          ? inputValue(node)
          : null;
      if (value === null) {
        innerNodes.push(node);
        continue;
      }
      const port = boundary(
        'chainInput',
        { node: node.id, port: 'out' },
        node,
        inputOrder++,
        node.id
      );
      if ('key' in port) return { refusal: port };
      if (port.kind !== 'chainInput') throw new Error('Expected a Chain input');
      portNodes.push({ ...port, raw: { ...port.raw, default: value, test: value } });
    }
    let outputOrder = 0;
    for (const node of chosen) {
      const ports = outputPorts(node);
      const first = ports[0];
      if (!first || ports.some(port => feedsComputation({ node: node.id, port }, wires, byId)))
        continue;
      const from = { node: node.id, port: first };
      const made = boundary('chainOutput', from, node, outputOrder);
      if ('key' in made) {
        const type = env.outputTypeOf(sheet, from);
        omitted.push(
          `${env.nodeTitle(node)} · ${env.portLabel(node, first)}${type === UNKNOWN ? '' : ` (${type})`}`
        );
        continue;
      }
      outputOrder++;
      portNodes.push(made);
      innerEdges.push({ from, to: { node: made.id, port: 'in' } });
    }
  }

  const minX = Math.min(...chosen.map(n => n.x));
  const minY = Math.min(...chosen.map(n => n.y));
  const anchor = { x: minX, y: minY };
  const estimated = (node: BmUiNode, wired: Wired) => estimatedSize(node, { wired });
  const sizeOf = env.sizeOf ?? estimated;
  const rects = new Map(
    innerNodes.map(n => [n.id, { x: n.x, y: n.y, ...sizeOf(n, wiredAt(innerEdges, n.id)) }])
  );
  const onSheet = sheet.frames.length ? sheet.nodes : [];
  const places = new Map(
    onSheet.map(n => [n.id, { x: n.x, y: n.y, ...sizeOf(n, wiredAt(sheet.edges, n.id)) }])
  );
  const frames = framesOfNodes(sheet.frames, places, inside, env.wholeSheet);
  const occupied: Rect[] = [...rects.values(), ...frames];
  /** The ports made from Inputs that are in a frame: there, in the Inputs' places */
  const framed = new Map<string, ChainBoundaryNode>();
  for (const port of portNodes) {
    const was = inside.has(port.id) ? places.get(port.id) : undefined;
    const own = new Map(was && [['', was]]);
    if (!was || !frames.some(frame => nodesInFrame(frame, own).length)) continue;
    const size = estimatedSize(port);
    const at = inPlaceOf(was, size, frames);
    framed.set(port.id, { ...port, ...at, raw: { ...port.raw, ...at } } as ChainBoundaryNode);
    occupied.push({ ...at, ...size });
  }
  const placed = portNodes.map(port => {
    const kept = framed.get(port.id);
    if (kept) return kept;
    const neighbors = innerEdges.flatMap(({ from, to }) => {
      const id =
        port.kind === 'chainInput'
          ? from.node === port.id
            ? to.node
            : null
          : to.node === port.id
            ? from.node
            : null;
      const rect = id ? rects.get(id) : undefined;
      // The port stands outside the frames its neighbour is in
      const own = new Map(rect && [['', rect]]);
      return rect ? [rect, ...frames.filter(frame => nodesInFrame(frame, own).length)] : [];
    });
    return placePort(port, neighbors, occupied, byId.get(port.id) ?? anchor);
  });
  const inner = {
    nodes: [
      ...placed.filter(n => n.kind === 'chainInput'),
      ...innerNodes,
      ...placed.filter(n => n.kind === 'chainOutput'),
    ],
    edges: innerEdges,
    frames,
  };
  const definition = env.define(inner);
  const instance: ChainNode = {
    kind: 'chain',
    id: instanceId,
    x: minX,
    y: minY,
    raw: {
      id: instanceId,
      type: 'chain',
      x: minX,
      y: minY,
      chain: definition.id,
      hash: definition.hash,
      params: {},
    },
    definition,
    params: {},
  };
  // The instance takes the first moved node's place in the sheet's order
  const first = sheet.nodes.findIndex(n => inside.has(n.id));
  const nodes = sheet.nodes.filter(n => !inside.has(n.id));
  nodes.splice(Math.min(first, nodes.length), 0, instance);
  return {
    definition,
    inner,
    outer: { nodes, edges: outerEdges, frames: sheet.frames.filter(f => !frames.includes(f)) },
    instance,
    moved: chosen.map(n => n.id),
    omitted,
  };
}

/** Collapse all: every node of the sheet but its File nodes */
export function collapseAllIds(sheet: CollapseSheet): string[] {
  return sheet.nodes.filter(n => !stays(n)).map(n => n.id);
}

// ---- Expand -------------------------------------------------------------------------------------

/** A conversion a wire's chip runs: its op, the op's version and every parameter */
export interface Conversion {
  op: ConverterOp;
  /** The higher of the document's and this build's */
  opVersion: number;
  params: Record<string, BmParam>;
  /** Its version or a parameter is one only a newer build knows: kept, defaults or not */
  newer: boolean;
}

export interface ExpandEnv {
  /** The next free node id on the sheet, each call a new one */
  newId(): string;
  /**
   * A new Input's or List input's source: inline text (in `encoding`, UTF-8 when absent) or hex,
   * its id in the document
   */
  newSource(form: 'text' | 'hex', value: string, encoding?: string): string;
  /** A node's title, in words */
  nodeTitle(node: BmUiNode): string;
  /** Whether a port's name is one the app gave it (an input kind's title): no name for a node */
  isDefaultName(name: string): boolean;
  /** The type a node's output gives (through reroutes), `UNKNOWN` when this build can't tell */
  outputTypeOf(sheet: FlowSheet, from: PortRef): string;
  /** The type an input port of a node takes; undefined for a port this build doesn't know */
  portTypeOf(node: BmUiNode, port: string): string | undefined;
  /**
   * The conversion a wire's chip runs in its sheet, or null when it has none or one this build
   * can't read. One kept as read for the wire's end alone is a conversion like the others
   */
  converterOf(sheet: FlowSheet, edge: BmEdge): Conversion | null;
  /** This build's conversion by an op with these parameters */
  conversion(op: ConverterOp, params: Record<string, BmParam>): Conversion;
  /** A converter's parameters by default (what a chip with nothing stored runs) */
  converterDefaults(op: ConverterOp): Record<string, BmParam>;
  /** An ordinary Decode text or Encode text node with these parameters */
  conversionNode(id: string, c: Conversion, at: { x: number; y: number }): BmUiNode;
  /** Whether a text can be held in an encoding, as an Input's text */
  encodes(text: string, encoding: string): boolean;
  /**
   * Places new nodes among these: each at the free place nearest its own, the ones placed before
   * it taken too; with `port`, one that is in the same of `frames` as the port it's made from. A wire
   * can show a row, so a node's size needs the sheet's wires as they will be
   */
  placer(
    among: readonly BmUiNode[],
    edges: readonly BmEdge[]
  ): {
    place(node: BmUiNode, port?: Rect, frames?: readonly Rect[]): { x: number; y: number };
  };
  /** Where a node is, with the size it has on a sheet with these wires */
  rectOf(node: BmUiNode, edges: readonly BmEdge[]): Rect;
}

export interface Expanded {
  sheet: CollapseSheet;
  /** The new nodes' ids (the inner nodes, the default holders, the conversion nodes) */
  added: string[];
  /** Each definition node's new id */
  ids: ReadonlyMap<string, string>;
}

const isBoundary = (n: BmUiNode) => n.kind === 'chainInput' || n.kind === 'chainOutput';

/** A float as the Number input's text: always with a point or an exponent, its zero's sign kept */
function floatText(value: number): string {
  const s = Object.is(value, -0) ? '-0' : String(value);
  return /^-?\d+$/.test(s) ? `${s}.0` : s;
}

/**
 * The node an unwired Chain input's default becomes, at its place, but for text: a bytes Input
 * (hex or text), a Number input, a List input. Null for a type no node
 * holds (a bool, a text: `expandInstance` makes the text's Input)
 */
function defaultHolder(
  port: Extract<BmUiNode, { kind: 'chainInput' }>,
  id: () => string,
  at: { x: number; y: number },
  env: ExpandEnv
): BmUiNode | null {
  const d = port.raw.default;
  if (!d) return null;
  const type = port.raw.valueType;
  const item = itemOf(type) as ListItemType | undefined;
  if (item) {
    const source = env.newSource('text', String(d.value));
    return {
      id: id(),
      ...at,
      kind: 'input.list',
      source,
      itemType: item,
      mark: 'dot',
      group: 'none',
      as: 'automatic',
      ...d.listReading,
    };
  }
  if (type === 'bytes') {
    const form = d.form === 'hex' ? 'hex' : 'text';
    return { id: id(), ...at, kind: 'input', source: env.newSource(form, String(d.value)) };
  }
  if (type === 'number') {
    if (d.numberReading)
      return {
        id: id(),
        ...at,
        kind: 'input.number',
        text: numberConstantText(String(d.value), d.form),
        ...d.numberReading,
      };
    const value = numberConstantValue(String(d.value), d.form);
    if (!value) return null;
    if (!value.integer)
      return {
        id: id(),
        ...at,
        kind: 'input.number',
        text: floatText(value.value),
        bits: 64,
        signed: true,
      };
    return {
      id: id(),
      ...at,
      kind: 'input.number',
      // In decimal, as the node writes it: the form a number was typed in isn't kept with it
      text: value.value.toString(),
      ...adaptedInteger(value.value),
    };
  }
  return null;
}

/** A node under a new id, moved, its own copy of what it holds */
export function withNodeId(n: BmUiNode, id: string, dx: number, dy: number): BmUiNode {
  const x = n.x + dx;
  const y = n.y + dy;
  if (n.kind === 'chain') return { ...n, id, x, y, raw: { ...n.raw, id, x, y } };
  if (n.kind === 'opaque') return { ...n, id, x, y, raw: { ...n.raw, id, x, y } };
  if (n.kind === 'chainInput') return { ...n, id, x, y, raw: { ...n.raw, id, x, y } };
  if (n.kind === 'chainOutput') return { ...n, id, x, y, raw: { ...n.raw, id, x, y } };
  return { ...n, id, x, y } as BmUiNode;
}

/**
 * Where a dissolved path's value starts: a port, the type it gives, and the conversions still to
 * run on it before any receiver (a chip of the wire into the instance)
 */
interface Point {
  from: PortRef;
  type: string;
  pending: Conversion[];
  fromTwin?: true;
  /** Where nodes made for the pending conversions go */
  at: { x: number; y: number };
  /** The point this one's value comes from (a Chain output's: the value wired into it) */
  parent?: Point;
  /** Its conversions are nodes now: `from` is the last one's output */
  made?: boolean;
  /** The converters on its way this build can't run (a newer BinEye's) */
  unknown: NonNullable<BmEdge['converter']>[];
}

/** Gap between nodes made for a path's conversions */
const CONVERSION_STEP = 240;

/**
 * An instance expanded into its definition's nodes. `inner` is the definition's sheet as the canvas
 * holds it (chain-sheet.ts `definitionSheet`), its Inputs' sources already the document's.
 *
 * Every value stays as it was. Each dissolved path (the wire into the instance, the Chain input,
 * the inner wire; or the inner wire, the Chain output, the wire out) ran the chips its segments
 * needed, in order; the one wire that replaces it runs the chip its own two ends need. When that
 * chip is the path's only conversion it carries the path's parameters; otherwise each conversion
 * is an ordinary Decode text or Encode text node on the path, with the same parameters.
 */
export function expandInstance(
  sheet: CollapseSheet,
  instanceId: string,
  inner: {
    nodes: readonly BmUiNode[];
    edges: readonly BmEdge[];
    frames: readonly SheetFrame[];
  },
  env: ExpandEnv
): Expanded | { refusal: CollapseRefusal } {
  const instance = sheet.nodes.find(n => n.id === instanceId);
  if (instance?.kind !== 'chain') return { refusal: refusal('notInstance') };
  const definition = instance.definition;
  const wiredInto = new Map<string, BmEdge>();
  for (const e of sheet.edges) if (e.to.node === instanceId) wiredInto.set(e.to.port, e);
  const outsOf = new Map<string, BmEdge[]>();
  for (const e of sheet.edges) {
    if (e.from.node !== instanceId) continue;
    const list = outsOf.get(e.from.port);
    if (list) list.push(e);
    else outsOf.set(e.from.port, [e]);
  }

  // A bool default with nothing wired: no node holds one
  for (const n of inner.nodes) {
    if (n.kind !== 'chainInput' || wiredInto.has(n.raw.port) || !n.raw.default) continue;
    if (n.raw.valueType === 'bool')
      return { refusal: refusal('boolDefault', { port: n.raw.name }) };
  }

  const body = inner.nodes.filter(n => !isBoundary(n));
  // A framed port's place counts like a node's: its Input goes there, and wired, the frame reaches it
  const framed = inner.nodes.filter(
    n =>
      n.kind === 'chainInput' &&
      inner.frames.some(
        frame =>
          nodesInFrame(frame, new Map([[n.id, { x: n.x, y: n.y, ...estimatedSize(n) }]])).length
      )
  );
  const placed = body.length ? [...body, ...framed] : inner.nodes;
  const dx = instance.x - Math.min(...placed.map(n => n.x));
  const dy = instance.y - Math.min(...placed.map(n => n.y));
  const ids = new Map<string, string>();
  const added: string[] = [];
  /** The nodes Expand makes besides the definition's: default holders, conversion nodes */
  const made = new Set<string>();
  /** Where the Chain input of each default holder is */
  const portOf = new Map<string, Rect>();
  const promotedValues = new Map<string, Map<string, unknown>>();
  for (const p of definition.params) {
    const value = instance.params[p.id];
    const form = instance.forms?.[p.id];
    for (const t of p.targets) {
      const of = promotedValues.get(t.node) ?? new Map<string, unknown>();
      if (value !== undefined) of.set(`v:${t.param}`, value);
      if (form !== undefined) of.set(`f:${t.param}`, form);
      promotedValues.set(t.node, of);
    }
  }
  const nodes: BmUiNode[] = [];
  // One set of names on the sheet: what the definition brings into it gives way
  const names = namesOf(sheet.nodes, storedName, instanceId);
  const freeName = (name: string) => {
    const free = numberedName(name, names);
    names.push(free);
    return free;
  };
  for (const n of body) {
    const id = env.newId();
    ids.set(n.id, id);
    added.push(id);
    let made = withNodeId(n, id, dx, dy);
    const given = givenName(made);
    if (given && made.kind !== 'opaque') made = { ...made, name: freeName(given) } as BmUiNode;
    const promoted = promotedValues.get(n.id);
    if (promoted?.size && (made.kind === 'op' || made.kind === 'chain' || made.kind === 'opaque')) {
      const held = (made.kind === 'opaque' ? made.raw : made) as {
        params?: Record<string, BmParam>;
        forms?: Record<string, unknown>;
      };
      const params = { ...held.params };
      const forms = { ...held.forms };
      for (const [key, value] of promoted) {
        if (key.startsWith('v:')) params[key.slice(2)] = value as never;
        else forms[key.slice(2)] = value as never;
      }
      const values = { params, ...(Object.keys(forms).length ? { forms } : {}) };
      // An opaque node's are its document node's, beside all it has that this build doesn't know
      if (made.kind === 'opaque') made = { ...made, raw: { ...made.raw, ...values } };
      else made = { ...made, ...values } as BmUiNode;
      if (made.kind === 'chain') made = { ...made, raw: { ...made.raw, params } };
    }
    nodes.push(made);
  }
  const byNewId = () => new Map(nodes.map(n => [n.id, n]));
  const outerSheet = { nodes: sheet.nodes, edges: sheet.edges };
  const innerSheet = { nodes: [...inner.nodes], edges: [...inner.edges] };
  const edges: BmEdge[] = sheet.edges.filter(
    e => e.to.node !== instanceId && e.from.node !== instanceId
  );

  /** The conversions still to run on a point's value: its source's, then its own */
  const pendingOf = (p: Point): Conversion[] => [
    ...(p.parent ? pendingOf(p.parent) : []),
    ...p.pending,
  ];
  /** Where a point's value starts while nothing is made for it: its source's start */
  const startOf = (p: Point): Point => (p.parent && !p.made ? startOf(p.parent) : p);

  /** A point's conversions as nodes (its source's first, shared): the point is then their output */
  const materialize = (point: Point) => {
    if (point.made) return;
    if (point.parent) {
      materialize(point.parent);
      point.from = { ...point.parent.from };
      point.type = point.parent.type;
      point.fromTwin = point.parent.fromTwin;
    }
    for (const c of point.pending) {
      const id = env.newId();
      nodes.push(env.conversionNode(id, c, point.at));
      added.push(id);
      made.add(id);
      edges.push({
        from: { ...point.from },
        to: { node: id, port: 'in' },
        ...(point.fromTwin ? { fromTwin: true as const } : {}),
      });
      point.from = { node: id, port: converterOutput(c.op) };
      point.type = convertedType(point.type, c.op);
      point.fromTwin = undefined;
      point.at = { x: point.at.x + CONVERSION_STEP, y: point.at.y };
    }
    point.pending = [];
    point.made = true;
  };

  /**
   * A chip as its wire stores it: the parameters that aren't its defaults, and a newer op version.
   * With an end whose type this build can't tell, all of it, as the document has it
   */
  const stored = (c: Conversion, unknownEnd = false) => {
    const { op, opVersion } = c;
    if (unknownEnd)
      return { converter: { op, params: {}, raw: { op, opVersion, params: c.params } } };
    const defaults = env.converterDefaults(c.op);
    const params: Record<string, BmParam> = {};
    for (const [k, v] of Object.entries(c.params))
      if (JSON.stringify(v) !== JSON.stringify(defaults[k])) params[k] = v;
    const versions = c.newer ? { opVersion } : {};
    return c.newer || Object.keys(params).length ? { converter: { op, params, ...versions } } : {};
  };

  /**
   * One receiver of a dissolved path: the value at `point`, through the receiver's own
   * conversions `extra`, into `to`. `unknown` are the path's converters this build can't run
   */
  interface Receiver {
    point: Point;
    extra: Conversion[];
    to: { to: PortRef; toTwin?: true; fromTwin?: boolean };
    nodeAt: { x: number; y: number };
    unknown: BmEdge['converter'][];
  }
  const receivers: Receiver[] = [];
  const takesOf = (r: Receiver) => {
    const receiver = byNewId().get(r.to.to.node) ?? sheet.nodes.find(n => n.id === r.to.to.node);
    return receiver ? env.portTypeOf(receiver, r.to.to.port) : undefined;
  };
  /** A wire between these types has an end this build can't tell: its chip is kept, not chosen */
  const unknownEnd = (type: string, takes: string | undefined) =>
    type === UNKNOWN || takes === undefined;
  /**
   * Whether a wire between these types runs `c` (nothing: no conversion) as its own chip. From a
   * start this build can't tell, a chip is run only into a port that takes what it gives: into one
   * that takes any type, the value would come as it is
   */
  const fits = (type: string, takes: string | undefined, c: Conversion | undefined) => {
    if (!c || !unknownEnd(type, takes)) return converterOpFor(type, takes) === (c?.op ?? null);
    if (takes === undefined) return true;
    return takes === convertedType('', c.op) || (c.op === FORMAT_JSON && takes === 'bytes');
  };
  /** Whether the new wire's own chip runs exactly what the path ran */
  const oneChip = (r: Receiver) => {
    const steps = [...pendingOf(r.point), ...r.extra];
    return steps.length <= 1 && fits(startOf(r.point).type, takesOf(r), steps[0]);
  };

  const connect = (r: Receiver) => {
    let { extra } = r;
    const point = r.point;
    const unknown = r.unknown[0];
    // From a node Expand made, its side socket; else the wire's own socket when it has one of its
    // own, else the start's
    const own = (p: Point) =>
      made.has(p.from.node)
        ? undefined
        : r.to.fromTwin === undefined
          ? p.fromTwin
          : r.to.fromTwin || undefined;
    if (unknown) {
      // A converter of a newer BinEye, the path's only conversion: kept on the wire as it is
      const start = startOf(point);
      edges.push({
        from: { ...start.from },
        to: { ...r.to.to },
        ...(own(start) ? { fromTwin: true as const } : {}),
        ...(r.to.toTwin ? { toTwin: true as const } : {}),
        converter: unknown,
      });
      return;
    }
    if (!point.made && oneChip(r)) {
      const start = startOf(point);
      const last = pendingOf(point)[0] ?? extra[0];
      edges.push({
        from: { ...start.from },
        to: { ...r.to.to },
        ...(own(start) ? { fromTwin: true as const } : {}),
        ...(r.to.toTwin ? { toTwin: true as const } : {}),
        ...(last ? stored(last, unknownEnd(start.type, takesOf(r))) : {}),
      });
      return;
    }
    materialize(point);
    let from = point.from;
    let fromTwin = own(point);
    let type = point.type;
    const takes = takesOf(r);
    let at = r.nodeAt;
    while (extra.length && (extra.length > 1 || !fits(type, takes, extra[0]))) {
      const c = extra[0];
      extra = extra.slice(1);
      const id = env.newId();
      nodes.push(env.conversionNode(id, c, at));
      added.push(id);
      made.add(id);
      edges.push({
        from: { ...from },
        to: { node: id, port: 'in' },
        ...(fromTwin ? { fromTwin: true as const } : {}),
      });
      from = { node: id, port: converterOutput(c.op) };
      type = convertedType(type, c.op);
      fromTwin = undefined;
      at = { x: at.x + CONVERSION_STEP, y: at.y };
    }
    edges.push({
      from: { ...from },
      to: { ...r.to.to },
      ...(fromTwin ? { fromTwin: true as const } : {}),
      ...(r.to.toTwin ? { toTwin: true as const } : {}),
      ...(extra[0] ? stored(extra[0], unknownEnd(type, takes)) : {}),
    });
  };

  /** A wire's converter that this build can't read as a conversion */
  const unreadable = (e: BmEdge, read: Conversion | null) =>
    e.converter?.raw && !read ? [e.converter] : [];

  // Where each Chain input's value comes from outside: the instance's wire, or its default's node
  const encodedDefaults = new Set<string>();
  const points = new Map<string, Point | null>();
  const fanOut = new Map<string, number>();
  for (const e of inner.edges) fanOut.set(e.from.node, (fanOut.get(e.from.node) ?? 0) + 1);
  for (const n of inner.nodes) {
    if (n.kind !== 'chainInput') continue;
    const at = { x: n.x + dx, y: n.y + dy };
    const wire = wiredInto.get(n.raw.port);
    if (wire) {
      const chip = env.converterOf(outerSheet, wire);
      points.set(n.id, {
        from: wire.from,
        type: env.outputTypeOf(outerSheet, wire.from),
        pending: chip ? [chip] : [],
        ...(wire.fromTwin ? { fromTwin: true as const } : {}),
        at,
        unknown: unreadable(wire, chip),
      });
      continue;
    }
    if (n.raw.valueType === 'text' && n.raw.default) {
      points.set(n.id, textDefault(n, at));
      continue;
    }
    const holder = defaultHolder(n, () => env.newId(), at, env);
    if (holder) {
      nodes.push({ ...holder, ...portName(n) } as BmUiNode);
      added.push(holder.id);
      made.add(holder.id);
      portOf.set(holder.id, { ...at, ...estimatedSize(n) });
      points.set(n.id, {
        from: { node: holder.id, port: 'out' },
        type: env.outputTypeOf({ nodes: [holder], edges: [] }, { node: holder.id, port: 'out' }),
        pending: [],
        at: { x: at.x + CONVERSION_STEP, y: at.y },
        unknown: [],
      });
    } else points.set(n.id, null);
  }

  /** The name a Chain input gives the node that holds its default */
  function portName({ raw }: Extract<BmUiNode, { kind: 'chainInput' }>) {
    const name = cleanName(raw.name);
    if (!name || nameProblem(name) || env.isDefaultName(name)) return {};
    return { name: freeName(name) };
  }

  /**
   * A text default: an Input holding the text. When every inner wire from the Chain input encodes
   * it the same way (Encode text into a bytes port, without a BOM, refusing what doesn't encode),
   * the Input holds it in that encoding and the wires carry its bytes; otherwise the Input holds
   * it as UTF-8 and its value is decoded back into the text first
   */
  function textDefault(n: Extract<BmUiNode, { kind: 'chainInput' }>, at: { x: number; y: number }) {
    const value = n.raw.default?.value;
    const text = typeof value === 'string' ? value : '';
    const chips = inner.edges
      .filter(e => e.from.node === n.id)
      .map(e => env.converterOf(innerSheet, e));
    const first = chips[0];
    const encoding =
      first?.op === ENCODE_TEXT &&
      !first.newer &&
      chips.every(c => JSON.stringify(c) === JSON.stringify(first)) &&
      first.params.bom !== true &&
      first.params.unencodable === 'error' &&
      typeof first.params.encoding === 'string' &&
      env.encodes(text, first.params.encoding)
        ? first.params.encoding
        : undefined;
    const same = encoding !== undefined;
    const id = env.newId();
    nodes.push({
      id,
      ...at,
      kind: 'input',
      ...portName(n),
      source: env.newSource('text', text, encoding),
    });
    added.push(id);
    made.add(id);
    portOf.set(id, { ...at, ...estimatedSize(n) });
    const point: Point = {
      from: { node: id, port: 'out' },
      type: 'bytes',
      pending: [],
      at: { x: at.x + CONVERSION_STEP, y: at.y },
      unknown: [],
    };
    if (same) {
      encodedDefaults.add(n.id);
      return point;
    }
    // A leading U+FEFF is the text's own: the decode keeps it
    const params: Record<string, BmParam> = { ...env.converterDefaults(DECODE_TEXT) };
    if (text.startsWith('\uFEFF')) params.bom = 'keep';
    point.pending = [env.conversion(DECODE_TEXT, params)];
    return point;
  }

  const outputNodes = new Map(
    inner.nodes.flatMap(n => (n.kind === 'chainOutput' ? [[n.id, n.raw.port] as const] : []))
  );
  for (const e of inner.edges) {
    const fromNode = inner.nodes.find(n => n.id === e.from.node);
    const port = outputNodes.get(e.to.node);
    const innerChip = env.converterOf(innerSheet, e);
    const fromInput = fromNode?.kind === 'chainInput';
    // Inner node to inner node: the wire as it was
    if (!fromInput && port === undefined) {
      const from = ids.get(e.from.node);
      const to = ids.get(e.to.node);
      if (from && to)
        edges.push({ ...e, from: { ...e.from, node: from }, to: { ...e.to, node: to } });
      continue;
    }
    let point: Point;
    if (fromInput) {
      const p = points.get(e.from.node);
      if (!p) continue;
      point = p;
    } else {
      const from = ids.get(e.from.node);
      if (!from) continue;
      point = {
        from: { node: from, port: e.from.port },
        type: env.outputTypeOf(innerSheet, e.from),
        pending: [],
        at: { x: 0, y: 0 },
        unknown: [],
      };
    }
    // An encoded text default's Input already holds the bytes the inner chip gave
    const own = innerChip && !(fromInput && encodedDefaults.has(e.from.node)) ? [innerChip] : [];
    const innerUnknown = unreadable(e, innerChip);
    // A wire from a Chain input that fans out keeps its own socket; a single one, the outside's
    const fromTwin = fromInput && (fanOut.get(e.from.node) ?? 0) > 1 ? !!e.fromTwin : undefined;
    if (port === undefined) {
      const to = ids.get(e.to.node);
      if (!to) continue;
      const toNode = byNewId().get(to) as BmUiNode;
      receivers.push({
        point,
        extra: own,
        to: {
          to: { node: to, port: e.to.port },
          ...(e.toTwin ? { toTwin: true as const } : {}),
          fromTwin,
        },
        nodeAt: { x: toNode.x - CONVERSION_STEP, y: toNode.y },
        unknown: [...point.unknown, ...innerUnknown],
      });
      continue;
    }
    // Into a Chain output: its value once, the inner chip one node for every receiver of the
    // instance's port, each receiver through its own chip
    const out = inner.nodes.find(n => n.id === e.to.node) as BmUiNode;
    const at = { x: out.x + dx, y: out.y + dy };
    const output: Point = {
      parent: point,
      from: { ...point.from },
      type: point.type,
      pending: own,
      at,
      unknown: [...point.unknown, ...innerUnknown],
    };
    for (const o of outsOf.get(port) ?? []) {
      const chip = env.converterOf(outerSheet, o);
      receivers.push({
        point: output,
        extra: chip ? [chip] : [],
        to: {
          to: { ...o.to },
          ...(o.toTwin ? { toTwin: true as const } : {}),
          fromTwin: fromInput ? fromTwin : !!o.fromTwin,
        },
        nodeAt: { x: at.x + CONVERSION_STEP, y: at.y },
        unknown: [...output.unknown, ...unreadable(o, chip)],
      });
    }
  }

  // A converter this build can't run stays only where it's the path's one conversion: then the new
  // wire keeps it as it is; otherwise its parameters can't be carried, and Expand is refused
  for (const r of receivers) {
    if (!r.unknown.length) continue;
    if (r.unknown.length > 1 || pendingOf(r.point).length || r.extra.length) {
      const receiver = byNewId().get(r.to.to.node) ?? sheet.nodes.find(n => n.id === r.to.to.node);
      return {
        refusal: refusal('unknownConverter', {
          to: receiver ? env.nodeTitle(receiver) : r.to.to.node,
        }),
      };
    }
  }
  // Each conversion one node where any receiver needs it as one: decided before any wire is
  // made, so no conversion runs both as a node and as a chip
  for (const r of receivers) if (!r.unknown.length && !oneChip(r)) materialize(r.point);
  for (const r of receivers) connect(r);

  // A wired promoted parameter: the wire into each target's port
  for (const p of definition.params) {
    const wire = wiredInto.get(p.id);
    if (!wire) continue;
    for (const t of p.targets) {
      const node = ids.get(t.node);
      if (!node) continue;
      edges.push({
        ...wire,
        from: { ...wire.from },
        to: { node, port: t.param },
      });
    }
  }

  // The nodes Expand made, each at the free place nearest the one it was given
  const placer = env.placer(
    [...sheet.nodes.filter(n => n.id !== instanceId), ...nodes.filter(n => !made.has(n.id))],
    edges
  );
  const brought = inner.frames.map(frame => ({ ...frame, x: frame.x + dx, y: frame.y + dy }));
  for (let k = 0; k < nodes.length; k++) {
    const n = nodes[k];
    if (made.has(n.id))
      nodes[k] = { ...n, ...placer.place(n, portOf.get(n.id), brought) } as BmUiNode;
  }
  const at = sheet.nodes.findIndex(n => n.id === instanceId);
  const out = sheet.nodes.filter(n => n.id !== instanceId);
  out.splice(at, 0, ...nodes);
  const rectsIn = (on: readonly BmUiNode[], wires: readonly BmEdge[]) =>
    new Map(on.map(n => [n.id, env.rectOf(n, wires)]));
  let frames = sheet.frames.length
    ? framesWithParts(sheet.frames, instanceId, new Set(added), {
        before: rectsIn(sheet.nodes, sheet.edges),
        after: rectsIn(out, edges),
        brought,
      })
    : sheet.frames;
  for (const frame of brought) frames = [...frames, { ...frame, id: nextFrameId(frames) }];
  return { sheet: { nodes: out, edges, frames }, added, ids };
}

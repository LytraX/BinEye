/**
 * Collapse and Expand (bitsmixer-chains.md 1.6): a selection of a sheet into a new chain's
 * definition with an instance in its place, and an instance back into its definition's nodes. Pure:
 * the page applies the result (open-chain.ts), the tests run it on sheets of their own.
 *
 * **Collapse:**
 * - the selected nodes move into the definition, at their positions relative to each other; File
 *   nodes, and a definition's own Chain inputs and outputs, stay where they are;
 * - each outside port wired into the selection is one Chain input (a source feeding three selected
 *   inputs is one Chain input fanning out), typed as the wire and named after the source's port; a
 *   wire into a parameter's port is a Chain input wired to that port inside;
 * - each selected port wired out of the selection is one Chain output, named after the port;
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
 * default becomes the node that holds it (an Input, a Number input, a List input). One level:
 * nested instances stay instances.
 */
import type { ChainDoc, ChainInputNodeDoc } from '@shared/format/bitsmixer/schema';
import { numberConstantValue } from '@shared/format/bitsmixer/chain-constants';
import type { FlowSheet } from '@shared/tools/bitsmixer/projection/ports';
import { itemOf } from '@shared/tools/bitsmixer/list-types';
import type {
  BmEdge,
  BmUiNode,
  ChainNode,
  ListItemType,
  NumberInputNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import { INPUT_BITS } from '@shared/tools/bitsmixer/projection/number-input';

export interface PortRef {
  node: string;
  port: string;
}

export interface CollapseSheet {
  nodes: BmUiNode[];
  edges: BmEdge[];
}

/** Why a Collapse or an Expand is refused: an i18n key and its values */
export interface CollapseRefusal {
  key: `tools.bitsmixer.collapse.refused.${string}`;
  values: Record<string, string | number>;
}

/** What Collapse asks of the sheet's rules (ports.ts, node-look.ts give the page's) */
export interface CollapseEnv {
  /** The type a node's output gives (through reroutes) */
  outputTypeOf(sheet: FlowSheet, from: PortRef): string;
  /** An output port's label: what a Chain input or output made from it is named */
  portLabel(node: BmUiNode, port: string): string;
  /** A node's title, in words */
  nodeTitle(node: BmUiNode): string;
  /** The new chain's definition from its sheet (pure: its hash, its card) */
  define(inner: { nodes: BmUiNode[]; edges: BmEdge[] }): ChainDoc;
  /** The instance's id on the sheet */
  instanceId: string;
  /**
   * The nodes of the definition shown that a promoted parameter targets: they can't leave it, as
   * a promoted value can't reach into another chain. Empty on a tab
   */
  promoted?: ReadonlyMap<string, string>;
}

export interface Collapsed {
  /** The new chain's definition */
  definition: ChainDoc;
  /** Its sheet: the moved nodes, its Chain inputs and outputs, its wires */
  inner: { nodes: BmUiNode[]; edges: BmEdge[] };
  /** The sheet after: the instance in the selection's place, its wires the crossing ones */
  outer: { nodes: BmUiNode[]; edges: BmEdge[] };
  /** The instance */
  instance: ChainNode;
  /** The moved nodes' ids */
  moved: string[];
}

/** Kinds that stay outside: their wires cross in (a linked file; a definition's own ports) */
const STAYS = new Set<BmUiNode['kind']>(['file', 'chainInput', 'chainOutput']);
/** Kinds a selection needs one of: the others only show or bend a value */
const COMPUTES = new Set<BmUiNode['kind']>([
  'op',
  'chain',
  'input',
  'input.number',
  'input.list',
  'opaque',
]);

/** The types a chain's port may declare (1.1): no `any` */
const PORT_TYPES = new Set([
  'bytes',
  'text',
  'number',
  'bool',
  'record',
  'list<bytes>',
  'list<text>',
  'list<number>',
  'list<bool>',
]);

const keyOf = (p: PortRef) => `${p.node}\u0000${p.port}`;

/** Gap between the moved nodes and the Chain inputs and outputs put beside them */
const PORT_GAP = 360;
const PORT_STEP = 150;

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
  const chosen = selection
    .map(id => byId.get(id))
    .filter((n): n is BmUiNode => !!n && !STAYS.has(n.kind));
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
  const ins = new Map<string, { node: BmUiNode; from: PortRef; to: PortRef[] }>();
  const outs = new Map<string, { node: BmUiNode; from: PortRef; to: PortRef[] }>();
  const portNodes: BmUiNode[] = [];
  const instanceId = env.instanceId;
  // Two ports of a side never share a name: "Input", "Input 2"
  const inNames = new Set<string>();
  const outNames = new Set<string>();
  const unique = (name: string, taken: Set<string>) => {
    let k = 2;
    let named = name;
    while (taken.has(named)) named = `${name} ${k++}`;
    taken.add(named);
    return named;
  };

  // Chain inputs: one per outside port wired in, in the order the wires come
  const boundary = (
    kind: 'chainInput' | 'chainOutput',
    from: PortRef,
    owner: BmUiNode
  ): BmUiNode | CollapseRefusal => {
    const type = env.outputTypeOf(sheet, from);
    if (!PORT_TYPES.has(type)) return refusal('type', { node: env.nodeTitle(owner) });
    const id = freshId('c', taken);
    const input = kind === 'chainInput';
    const k = (input ? ins : outs).size + 1;
    const raw = {
      id,
      x: 0,
      y: 0,
      type: kind,
      port: `${input ? 'i' : 'o'}${k}`,
      name: unique(env.portLabel(owner, from.port), input ? inNames : outNames),
      order: k - 1,
      valueType: type,
    } as ChainInputNodeDoc;
    return { id, x: 0, y: 0, kind, raw } as BmUiNode;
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
        const made = boundary('chainInput', e.from, byId.get(e.from.node) as BmUiNode);
        if ('key' in made) return { refusal: made };
        port = { node: made, from: e.from, to: [] };
        ins.set(key, port);
        portNodes.push(made);
        // The instance's port, wired from the outside source on the source's socket
        outerEdges.push({
          from: { ...e.from },
          to: { node: instanceId, port: (made as { raw: { port: string } }).raw.port },
          ...end(e, 'from'),
        });
      }
      port.to.push(e.to);
      // Inside: the Chain input into the receiver, the chip kept with the receiver
      // Each receiver's wire keeps both its sockets, so Expand gives them back as they were
      innerEdges.push({ ...e, from: { node: port.node.id, port: 'out' } });
    } else {
      const key = keyOf(e.from);
      let port = outs.get(key);
      if (!port) {
        const made = boundary('chainOutput', e.from, byId.get(e.from.node) as BmUiNode);
        if ('key' in made) return { refusal: made };
        port = { node: made, from: e.from, to: [] };
        outs.set(key, port);
        portNodes.push(made);
        innerEdges.push({
          from: { ...e.from },
          to: { node: made.id, port: 'in' },
          ...end(e, 'from'),
        });
      }
      port.to.push(e.to);
      outerEdges.push({
        ...e,
        from: { node: instanceId, port: (port.node as { raw: { port: string } }).raw.port },
      });
    }
  }

  // Where things go: the moved nodes keep their places; the Chain inputs left of their first
  // receiver's column, the outputs right of the selection, in the order made
  const minX = Math.min(...chosen.map(n => n.x));
  const minY = Math.min(...chosen.map(n => n.y));
  const maxX = Math.max(...chosen.map(n => n.x));
  const place = (list: BmUiNode[], x: number) =>
    list.map((n, i) => {
      const y = Math.round(minY + i * PORT_STEP);
      const raw = { ...(n as { raw: object }).raw, x, y };
      return { ...n, x, y, raw } as BmUiNode;
    });
  const placedIns = place(
    portNodes.filter(n => n.kind === 'chainInput'),
    Math.round(minX - PORT_GAP)
  );
  const placedOuts = place(
    portNodes.filter(n => n.kind === 'chainOutput'),
    Math.round(maxX + PORT_GAP)
  );
  const inner = {
    nodes: [...placedIns, ...chosen, ...placedOuts],
    edges: innerEdges,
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
    outer: { nodes, edges: outerEdges },
    instance,
    moved: chosen.map(n => n.id),
  };
}

/** Collapse all: every node of the sheet but its File nodes */
export function collapseAllIds(sheet: CollapseSheet): string[] {
  return sheet.nodes.filter(n => !STAYS.has(n.kind)).map(n => n.id);
}

// ---- Expand -------------------------------------------------------------------------------------

export interface ExpandEnv {
  /** The next free node id on the sheet, each call a new one */
  newId(): string;
  /** A new Input's or List input's source: inline text or hex, its id in the document */
  newSource(form: 'text' | 'hex', value: string): string;
  /** A node's title, in words */
  nodeTitle(node: BmUiNode): string;
}

export interface Expanded {
  sheet: { nodes: BmUiNode[]; edges: BmEdge[] };
  /** The new nodes' ids (the inner nodes and the default holders) */
  added: string[];
}

const isBoundary = (n: BmUiNode) => n.kind === 'chainInput' || n.kind === 'chainOutput';

/** The smallest width an integer fits at, signed when it's negative */
function widthOf(value: bigint): NumberInputNode['bits'] {
  const signed = value < 0n;
  for (const bits of INPUT_BITS) {
    const b = BigInt(bits);
    if (signed ? value >= -(1n << (b - 1n)) : value < 1n << b) return bits;
  }
  return 1024;
}

/**
 * The node an unwired Chain input's default becomes, at its place: an Input (bytes, text), a
 * Number input, a List input. Null for a type no node holds (a bool)
 */
function defaultHolder(
  port: Extract<BmUiNode, { kind: 'chainInput' }>,
  id: string,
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
      id,
      ...at,
      kind: 'input.list',
      source,
      itemType: item,
      mark: 'dot',
      group: 'none',
      as: 'automatic',
    };
  }
  if (type === 'bytes' || type === 'text') {
    const form = type === 'bytes' && d.form === 'hex' ? 'hex' : 'text';
    return { id, ...at, kind: 'input', source: env.newSource(form, String(d.value)) };
  }
  if (type === 'number') {
    const value = numberConstantValue(String(d.value), d.form);
    if (!value) return null;
    if (!value.integer) {
      const s = String(value.value);
      return {
        id,
        ...at,
        kind: 'input.number',
        text: /^-?\d+$/.test(s) ? `${s}.0` : s,
        bits: 64,
        signed: true,
      };
    }
    return {
      id,
      ...at,
      kind: 'input.number',
      text: value.value.toString(),
      bits: widthOf(value.value),
      signed: value.value < 0n,
    };
  }
  return null;
}

/** A node under a new id, its own copy of what it holds */
function renamed(n: BmUiNode, id: string, dx: number, dy: number): BmUiNode {
  const x = n.x + dx;
  const y = n.y + dy;
  if (n.kind === 'chain') return { ...n, id, x, y, raw: { ...n.raw, id, x, y } };
  if (n.kind === 'opaque') return { ...n, id, x, y, raw: { ...n.raw, id, x, y } };
  return { ...n, id, x, y } as BmUiNode;
}

/**
 * An instance expanded into its definition's nodes. `inner` is the definition's sheet as the canvas
 * holds it (chain-sheet.ts `definitionSheet`), its Inputs' sources already the document's
 */
export function expandInstance(
  sheet: CollapseSheet,
  instanceId: string,
  inner: { nodes: readonly BmUiNode[]; edges: readonly BmEdge[] },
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
  const placed = body.length ? body : inner.nodes;
  const dx = instance.x - Math.min(...placed.map(n => n.x));
  const dy = instance.y - Math.min(...placed.map(n => n.y));
  const ids = new Map<string, string>();
  const added: string[] = [];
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
  for (const n of body) {
    const id = env.newId();
    ids.set(n.id, id);
    added.push(id);
    let made = renamed(n, id, dx, dy);
    const promoted = promotedValues.get(n.id);
    if (promoted && (made.kind === 'op' || made.kind === 'chain')) {
      const params = { ...made.params };
      const forms = { ...(made.forms ?? {}) };
      for (const [key, value] of promoted) {
        if (key.startsWith('v:')) params[key.slice(2)] = value as never;
        else forms[key.slice(2)] = value as never;
      }
      made = {
        ...made,
        params,
        ...(Object.keys(forms).length ? { forms } : {}),
      } as BmUiNode;
      if (made.kind === 'chain') made = { ...made, raw: { ...made.raw, params } };
    }
    nodes.push(made);
  }

  // Where each Chain input's value comes from outside: the instance's wire, or its default's node
  const sources = new Map<string, { from: PortRef; edge?: BmEdge } | null>();
  for (const n of inner.nodes) {
    if (n.kind !== 'chainInput') continue;
    const wire = wiredInto.get(n.raw.port);
    if (wire) {
      sources.set(n.id, { from: wire.from, edge: wire });
      continue;
    }
    const id = env.newId();
    const holder = defaultHolder(n, id, { x: n.x + dx, y: n.y + dy }, env);
    if (holder) {
      nodes.push(holder);
      added.push(id);
      sources.set(n.id, { from: { node: id, port: 'out' } });
    } else sources.set(n.id, null);
  }
  const edges: BmEdge[] = sheet.edges.filter(
    e => e.to.node !== instanceId && e.from.node !== instanceId
  );
  const outputNodes = new Map(
    inner.nodes.flatMap(n => (n.kind === 'chainOutput' ? [[n.id, n.raw.port] as const] : []))
  );
  for (const e of inner.edges) {
    const fromNode = inner.nodes.find(n => n.id === e.from.node);
    // The start: an inner node's port, or what the Chain input reads outside
    let from: PortRef;
    let fromTwin: true | undefined;
    let outerIn: BmEdge | undefined;
    if (fromNode?.kind === 'chainInput') {
      const source = sources.get(fromNode.id);
      if (!source) continue;
      from = source.from;
      outerIn = source.edge;
      fromTwin = e.fromTwin ?? outerIn?.fromTwin;
    } else {
      const id = ids.get(e.from.node);
      if (!id) continue;
      from = { node: id, port: e.from.port };
      fromTwin = e.fromTwin;
    }
    // The ends: an inner node's port, or every receiver of the Chain output outside
    const port = outputNodes.get(e.to.node);
    const targets: { to: PortRef; toTwin?: true; outerOut?: BmEdge }[] =
      port !== undefined
        ? (outsOf.get(port) ?? []).map(o => ({ to: o.to, toTwin: o.toTwin, outerOut: o }))
        : ids.has(e.to.node)
          ? [{ to: { node: ids.get(e.to.node) as string, port: e.to.port }, toTwin: e.toTwin }]
          : [];
    for (const t of targets) {
      const twin = t.outerOut ? t.outerOut.fromTwin : fromTwin;
      // The chip: the receiver's own segment's (outside for an output's receiver), else the one
      // the value had on the way in
      const converter = t.outerOut?.converter ?? e.converter ?? outerIn?.converter;
      edges.push({
        from: { ...from },
        to: { ...t.to },
        ...(twin ? { fromTwin: true as const } : {}),
        ...(t.toTwin ? { toTwin: true as const } : {}),
        ...(converter ? { converter } : {}),
      });
    }
  }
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

  const at = sheet.nodes.findIndex(n => n.id === instanceId);
  const out = sheet.nodes.filter(n => n.id !== instanceId);
  out.splice(at, 0, ...nodes);
  return { sheet: { nodes: out, edges }, added };
}

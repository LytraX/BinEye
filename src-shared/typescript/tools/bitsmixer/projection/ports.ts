import type { Edge, PortRef } from '../../../format/words';
import type { BmChain } from '../client/types';
import { walkDeep, type DeepWalk } from '../../../utils/deep-walk';
import { bypassPair, isBypassPair, type OpSpec } from '../op-spec';
import { isList, itemOf, liftOutputs, typing, type NoListOf, type Typing } from '../list-types';
import { bypassRules } from './bypass';
import { edgesInto, edgeTo, nodeIn } from './lookup';
import { chainPair, chainPorts, enginePair, promotedParams } from './chain-interface';
import { CHECK_FAILURES, CHECK_PASSED, nextLetter } from './check';
import { isRequestNode, requestNames } from './request';
import { secretType } from './secret';
import { outputText } from './variables';
import {
  nodeSpec,
  TEMPLATE_OP,
  templatePortId,
  templateSlotOf,
  templateSlotWord,
} from './template';
import { slotWord } from './text-slots';
import { REPORT_HTML, reportMarkdown, reportPortId } from './report-markdown';
import { treeOutline, treeSockets, treePorts, TREE_SLOTS_MAX } from './tree-rows';
import { definitionOfProjection } from './projected-definitions';
import { converterOpFor, converterRules, typeGiven, type ActiveConverter } from './converters';
import {
  DIFF_A,
  DIFF_B,
  DIFF_CHANGES,
  DIFF_PATCH,
  DIFF_SAME,
  FILE_OUT,
  COUNTS_TYPE,
  MONITOR_IN,
  type BmUiNode,
  type BmSheet,
  type BmEdge,
  type ConverterOp,
  type NumberInputNode,
} from './sheet';

export type OpLookup = (id: string) => OpSpec | undefined;

export interface BmPort {
  label?: string;
  chainInput?: boolean;
  id: string;
  direction: 'in' | 'out';
  /** The value type (`bytes`, `text`, ...); `any` for a monitor's input */
  type: string;
  /** A parameter's port, anchored to the parameter's row */
  param?: boolean;
  scalarOnly?: boolean;
  atTreeSlotLimit?: boolean;
  /** Other types an input takes as they are (its spec's `accepts`), besides `portTakes` */
  accepts?: readonly string[];
  /** What a port of type `any` doesn't take after all: an image, where the page shows no pixels */
  refuses?: readonly string[];
  /** A list port's item types (its spec's `items`) */
  items?: readonly string[];
  /**
   * A Chain input's or output's port: the node's first wire gives it its type (the sheet store's
   * `connect`), so one with no wire yet fits any value type
   */
  firstWire?: boolean;
}

/** A node's flow of types: its op's typing (which ports run per item), and its outputs' types */
export interface NodeFlow {
  typing: Typing | null;
  outputs: Record<string, string>;
  /** The outputs that give what an input gets, when this build can't tell what that is (`typeKnown`) */
  unknown?: ReadonlySet<string>;
}

/** What a text is written from as it is, without a converter */
const AS_TEXT = ['bytes', 'number', 'bool'] as const;
/** What a view that shows no pixels doesn't take */
const NO_PIXELS = ['image'] as const;

export type FlowSheet = Pick<BmSheet, 'nodes' | 'edges'>;

/** What the sheet alone doesn't tell of its values, by who holds them; each absent: there is one */
export interface ValueFacts {
  /** Whether a source has data */
  source?: (id: string | null) => boolean;
  /** Whether a Number has one: a linked one may not */
  number?: (node: NumberInputNode) => boolean;
  /** Whether a Request has a reply, and with `port` whether that is in it */
  reply?: (request: string, port?: string) => boolean;
  /** Whether a Tree view's pin found its value */
  pin?: (tree: string, pin: string) => boolean;
  /** A Chain input's value inside an instance (its port's wire, else its default) */
  boundary?: (node: string) => boolean;
  /** Inside an instance: a node's parameters it promotes, whose wire outside brings nothing */
  promoted?: (node: string) => readonly string[];
  /**
   * The answers found so far, for asking of many nodes of one sheet whose values don't change:
   * each walk would go all the way up again
   */
  known?: Map<string, string | null>;
}

export function portRules(specOf: OpLookup) {
  const { activeConverter } = converterRules(specOf);
  const { passingPair } = bypassRules(specOf);

  function portsOf(node: BmUiNode): BmPort[] {
    switch (node.kind) {
      case 'file':
      case 'input':
        return [{ id: FILE_OUT, direction: 'out', type: 'bytes' }];
      // The Number and List inputs: a number, a list of their item type
      case 'input.number':
        return [{ id: FILE_OUT, direction: 'out', type: 'number' }];
      case 'input.list':
        return [{ id: FILE_OUT, direction: 'out', type: `list<${node.itemType}>` }];
      case 'secret':
        return [{ id: FILE_OUT, direction: 'out', type: secretType(node.form) }];
      case 'variables':
        return (node.definition?.variables ?? []).map(({ id, name }) => ({
          id,
          label: name,
          direction: 'out',
          type: 'text',
        }));
      case 'request.http': {
        const text = { direction: 'in', type: 'text', accepts: AS_TEXT, scalarOnly: true } as const;
        const rows = { direction: 'in', type: 'record' } as const;
        return [
          { id: 'address', ...text },
          ...requestNames(node).map(name => ({
            id: templatePortId(name),
            label: slotWord(name, 'mustache'),
            ...text,
          })),
          { id: 'parameters', ...rows },
          { id: 'headers', ...rows },
          { id: 'cookies', ...text, accepts: [...AS_TEXT, 'record'] },
          { id: 'fields', ...rows },
          { id: 'body', direction: 'in', type: 'bytes', accepts: ['text'], scalarOnly: true },
          { id: FILE_OUT, direction: 'out', type: 'bytes' },
          { id: 'status', direction: 'out', type: 'number' },
          { id: 'replyHeaders', direction: 'out', type: 'record' },
          { id: 'replyCookies', direction: 'out', type: 'text' },
          { id: 'reply', direction: 'out', type: 'record' },
          { id: 'raw', direction: 'out', type: 'bytes' },
          { id: 'redirects', direction: 'out', type: 'list<bytes>' },
        ];
      }
      // The Reroute: a wire's dot — its input in, any number of wires out
      case 'reroute':
        return [
          { id: 'in', direction: 'in', type: 'any' },
          { id: 'out', direction: 'out', type: 'any' },
        ];
      case 'opaque':
        return [];
      case 'chainInput':
        return [
          {
            id: 'out',
            direction: 'out',
            type: node.raw.valueType,
            label: node.raw.name,
            firstWire: true,
          },
        ];
      case 'chainOutput':
        return [
          {
            id: 'in',
            direction: 'in',
            type: node.raw.valueType,
            label: node.raw.name,
            firstWire: true,
          },
        ];
      case 'chain': {
        const { inputs, outputs } = chainPorts(node.definition);
        return [
          ...inputs.map(p => ({
            id: p.port,
            direction: 'in' as const,
            type: p.valueType,
            label: p.name,
            chainInput: true,
          })),
          ...promotedParams(node.definition, specOf).flatMap(p =>
            p.param.port
              ? [
                  {
                    id: p.id,
                    direction: 'in' as const,
                    type: p.param.port.type,
                    label: p.name,
                    param: true,
                    chainInput: true,
                  },
                ]
              : []
          ),
          ...outputs.map(p => ({
            id: p.port,
            direction: 'out' as const,
            type: p.valueType,
            label: p.name,
          })),
        ];
      }
      case 'monitor.hex':
        return [{ id: MONITOR_IN, direction: 'in', type: 'any' }];
      case 'monitor.text':
        return [{ id: MONITOR_IN, direction: 'in', type: 'any', refuses: NO_PIXELS }];
      // Bytes in (a text as its UTF-8 bytes), or the counts of a histogram
      case 'monitor.entropy':
        return [{ id: MONITOR_IN, direction: 'in', type: 'bytes', accepts: [COUNTS_TYPE] }];
      // An image as it is: shown, and saved as a PNG
      case 'monitor.image':
      case 'monitor.save':
        return [{ id: MONITOR_IN, direction: 'in', type: 'bytes', accepts: ['image'] }];
      case 'monitor.tree':
        // A record in; each pin a port out, by the pin's id
        return [
          {
            id: MONITOR_IN,
            direction: 'in',
            type: 'record',
            accepts: ['list'],
            refuses: NO_PIXELS,
          },
          ...node.pins.map(p => ({ id: p.id, direction: 'out' as const, type: p.type })),
        ];
      case 'tree': {
        const used = new Set(treePorts(node.rows).map(port => port.id));
        return [
          ...treeSockets(treeOutline(node.rows)).map(p => ({
            id: p.id,
            direction: 'in' as const,
            type: p.role === 'name' ? 'bytes' : 'any',
            refuses: NO_PIXELS,
            ...(p.role === 'name' ? { accepts: ['text'], scalarOnly: !p.paired } : {}),
            atTreeSlotLimit: used.size >= TREE_SLOTS_MAX && !used.has(p.id),
          })),
          { id: 'out', direction: 'out', type: 'record' },
        ];
      }
      case 'monitor.report':
        return [
          ...reportMarkdown(node).names.map(name => ({
            id: reportPortId(name),
            label: name,
            direction: 'in' as const,
            type: 'any',
          })),
          { id: REPORT_HTML, direction: 'out', type: 'text' },
        ];
      case 'monitor.diff':
        // Two values in, compared; whether they're the same, how many changes and the patch out
        return [
          { id: DIFF_A, direction: 'in', type: 'any', refuses: NO_PIXELS },
          { id: DIFF_B, direction: 'in', type: 'any', refuses: NO_PIXELS },
          { id: DIFF_SAME, direction: 'out', type: 'bool' },
          { id: DIFF_CHANGES, direction: 'out', type: 'number' },
          { id: DIFF_PATCH, direction: 'out', type: 'text' },
        ];
      case 'monitor.check': {
        // Its letters (wired, or kept while a row uses them) and one empty port at the end; its two
        // outputs
        const next = nextLetter(node.inputs);
        return [
          ...[...node.inputs, ...(next ? [next] : [])].map(l => ({
            id: l,
            direction: 'in' as const,
            type: 'any',
            refuses: NO_PIXELS,
          })),
          { id: CHECK_PASSED, direction: 'out', type: 'bool' },
          { id: CHECK_FAILURES, direction: 'out', type: 'number' },
        ];
      }
      case 'op': {
        const opSpec = specOf(node.op);
        if (!opSpec) return [];
        // Template's inputs are its slots, by name (template.ts)
        const spec = nodeSpec(opSpec, node.params);
        const named = spec !== opSpec;
        return [
          ...spec.inputs.map(p => ({
            id: p.id,
            direction: 'in' as const,
            type: p.type,
            ...(named
              ? { label: templateSlotWord(node.params, templateSlotOf(p.id) ?? p.id) }
              : {}),
            ...(p.accepts ? { accepts: p.accepts } : {}),
            ...(p.items ? { items: p.items } : {}),
          })),
          ...spec.params
            .filter(p => p.port)
            .map(p => ({
              id: p.id,
              direction: 'in' as const,
              type: p.port?.type ?? 'bytes',
              param: true,
              ...(p.port?.accepts ? { accepts: p.port.accepts } : {}),
            })),
          // An internal output isn't a port: only the page's own nodes read it
          ...spec.outputs
            .filter(p => !p.internal)
            .map(p => ({ id: p.id, direction: 'out' as const, type: p.type })),
        ];
      }
    }
  }

  function portOf(node: BmUiNode, portId: string): BmPort | undefined {
    return portsOf(node).find(p => p.id === portId);
  }

  const flowMemo = new WeakMap<
    readonly BmUiNode[],
    WeakMap<readonly Edge[], Map<string, NodeFlow>>
  >();

  function memoOf(sheet: FlowSheet): Map<string, NodeFlow> {
    let byEdges = flowMemo.get(sheet.nodes);
    if (!byEdges) {
      byEdges = new WeakMap();
      flowMemo.set(sheet.nodes, byEdges);
    }
    let m = byEdges.get(sheet.edges);
    if (!m) {
      m = new Map();
      byEdges.set(sheet.edges, m);
    }
    return m;
  }

  /**
   * The types a node's outputs give in this sheet: a list where its op runs per item (a list wired
   * into a single-value port), an output that follows an input (Split, Item at) or a parameter
   * (Query's Values), a bypassed pair's output its input's type. Memoised per sheet
   */
  function flowOf(sheet: FlowSheet, nodeId: string): NodeFlow {
    const memo = memoOf(sheet);
    const known = memo.get(nodeId);
    if (known) return known;
    const seen = new Set<string>();
    const walk = (id: string) => flowWalk(sheet, id, memo, seen);
    return walkDeep(walk(nodeId), walk, id => memo.get(id));
  }

  /** `flowOf` of one node, from the flows of the nodes wired into it. `seen`: the nodes begun */
  function* flowWalk(
    sheet: FlowSheet,
    nodeId: string,
    memo: Map<string, NodeFlow>,
    seen: Set<string>
  ): DeepWalk<string, NodeFlow> {
    const node = nodeIn(sheet.nodes, nodeId);
    const fixed: NodeFlow = { typing: null, outputs: {} };
    if (!node || seen.has(nodeId)) return fixed;
    seen.add(nodeId);
    for (const p of portsOf(node)) if (p.direction === 'out') fixed.outputs[p.id] = p.type;
    // The Reroute: its output carries whatever feeds its input; with nothing on it, `any`
    if (node.kind === 'reroute') {
      const e = edgeTo(sheet.edges, { node: nodeId, port: 'in' });
      const from = e && (yield e.from.node);
      fixed.outputs.out = from ? typeAt(from, e.from.port) : 'any';
      if (from && !isKnownAt(from, e.from.port)) fixed.unknown = new Set(['out']);
      memo.set(nodeId, fixed);
      return fixed;
    }
    // A Tree view on a list: each pin is an item, of the list's item type
    if (node.kind === 'monitor.tree') {
      const e = edgeTo(sheet.edges, { node: nodeId, port: MONITOR_IN });
      const from = e && (yield e.from.node);
      const item = from ? itemOf(typeAt(from, e.from.port)) : null;
      if (item) for (const p of node.pins) fixed.outputs[p.id] = item;
      if (from && !isKnownAt(from, e.from.port)) fixed.unknown = new Set(node.pins.map(p => p.id));
    }
    if (node.kind === 'chain') {
      const flow = yield* chainFlow(sheet, node, fixed);
      memo.set(nodeId, flow);
      return flow;
    }
    if (node.kind !== 'op') {
      memo.set(nodeId, fixed);
      return fixed;
    }
    const opSpec = specOf(node.op);
    if (!opSpec) {
      memo.set(nodeId, fixed);
      return fixed;
    }
    const spec = nodeSpec(opSpec, node.params);
    const inputs: Record<string, string> = {};
    const unsure = new Set<string>();
    for (const e of edgesInto(sheet.edges, nodeId)) {
      const from = yield e.from.node;
      if (!isKnownAt(from, e.from.port)) {
        unsure.add(e.to.port);
        continue;
      }
      const carried = typeAt(from, e.from.port);
      const port = portsOf(node).find(p => p.id === e.to.port && p.direction === 'in');
      const op = converterOpFor(carried, port?.type, port?.accepts);
      inputs[e.to.port] = typeGiven(carried, op && activeConverter(e, op));
    }
    const pair = passingPair(node);
    const t = typing(spec, inputs, node.params, !!pair, !!node.repeat);
    const flow: NodeFlow = { typing: t, outputs: t.ok ? { ...t.outputs } : fixed.outputs };
    // Bypassed: the pair's output is what its input gets, a list or not
    if (pair && inputs[pair.from] !== undefined) flow.outputs[pair.to] = inputs[pair.from];
    const unknown = spec.outputs.filter(o => o.typeOf && unsure.has(o.typeOf)).map(o => o.id);
    if (pair && unsure.has(pair.from)) unknown.push(pair.to);
    if (unknown.length) flow.unknown = new Set(unknown);
    memo.set(nodeId, flow);
    return flow;
  }

  /**
   * A chain instance's flow (bitsmixer-chains.md 3.2), the lifting rule at its ports: a list into a
   * single-value Chain input or a wired promoted parameter runs the whole chain per item, and an
   * output gives a list or is left out, as an op's. A bypassed instance's pair gives what its input
   * gets.
   */
  function* chainFlow(
    sheet: FlowSheet,
    node: Extract<BmUiNode, { kind: 'chain' }>,
    fixed: NodeFlow
  ): DeepWalk<string, NodeFlow> {
    const ports = portsOf(node);
    const inputs: Record<string, string> = {};
    const liftedPorts: string[] = [];
    const unsure = new Set<string>();
    for (const e of edgesInto(sheet.edges, node.id)) {
      const from = yield e.from.node;
      if (!isKnownAt(from, e.from.port)) {
        unsure.add(e.to.port);
        continue;
      }
      const carried = typeAt(from, e.from.port);
      const port = ports.find(p => p.id === e.to.port && p.direction === 'in');
      const op = converterOpFor(carried, port?.type, port?.accepts);
      inputs[e.to.port] = typeGiven(carried, op && activeConverter(e, op));
      if (port && !isList(port.type) && itemOf(carried) !== null) liftedPorts.push(e.to.port);
    }
    const pair = passingPair(node);
    const outputs: Record<string, string> = { ...fixed.outputs };
    let t: Typing = { ok: true, lifted: liftedPorts.length > 0, liftedPorts, outputs };
    if (liftedPorts.length) {
      const one = chainPorts(node.definition).outputs.map(o => ({ id: o.port, type: o.valueType }));
      const passed = node.repeat ? chainPair(node.definition)?.to : undefined;
      const { types, leftOut, refused } = liftOutputs(one, passed);
      Object.assign(outputs, types);
      if (!pair && refused) t = { ok: false, error: refused };
      else if (!pair && Object.keys(leftOut).length) t = { ...t, leftOut };
    }
    // With no wire there it passes its default, whatever comes into its other inputs
    if (pair) outputs[pair.to] = inputs[pair.from] ?? fixed.outputs[pair.to];
    return {
      typing: t,
      outputs: t.ok ? outputs : fixed.outputs,
      ...(pair && unsure.has(pair.from) ? { unknown: new Set([pair.to]) } : {}),
    };
  }

  const typeAt = (flow: NodeFlow, port: string): string => flow.outputs[port] ?? 'bytes';

  const isKnownAt = ({ outputs, unknown }: NodeFlow, port: string): boolean =>
    port in outputs && !unknown?.has(port);

  /** The type an output port gives in this sheet (`flowOf`) */
  function outputTypeOf(sheet: FlowSheet, from: PortRef): string {
    return typeAt(flowOf(sheet, from.node), from.port);
  }

  /** Why an output of a node run per item has no value (`Typing`'s `leftOut`), or null */
  function leftOutAt(sheet: FlowSheet, from: PortRef): NoListOf | null {
    const t = flowOf(sheet, from.node).typing;
    return (t?.ok && t.leftOut?.[from.port]) || null;
  }

  /**
   * Whether this build can tell the type an output gives: not an opaque node's, an op's it doesn't
   * have, a port's a newer version added, nor what gives on the value of one (a reroute, First)
   */
  function typeKnown(sheet: FlowSheet, from: PortRef): boolean {
    return isKnownAt(flowOf(sheet, from.node), from.port);
  }

  /**
   * Whether a wire has an end whose type this build can't tell. Whether it needs a converter, and
   * which, is then for the build that can: it stays as the document has it
   */
  function unknownEnd(sheet: FlowSheet, edge: BmEdge): boolean {
    const to = nodeIn(sheet.nodes, edge.to.node);
    return !to || !portOf(to, edge.to.port) || !typeKnown(sheet, edge.from);
  }

  /**
   * The converter a wire needs now (converters.ts): Decode text for bytes into a `text`
   * port, Encode text for text into a `bytes` port (a list of either per item); null when the types
   * don't differ that way
   */
  function neededConverter(sheet: FlowSheet, edge: BmEdge): ConverterOp | null {
    // A newer BinEye's converter: none this build runs
    if (edge.converter?.raw || unknownEnd(sheet, edge)) return null;
    const b = nodeIn(sheet.nodes, edge.to.node);
    const port = b && portOf(b, edge.to.port);
    return converterOpFor(outputTypeOf(sheet, edge.from), port?.type, port?.accepts);
  }

  /** A wire's converter with its parameters (the defaults under what it keeps), or null */
  function converterOf(sheet: FlowSheet, edge: BmEdge): ActiveConverter | null {
    const op = neededConverter(sheet, edge);
    return op ? activeConverter(edge, op) : null;
  }

  /**
   * The ports of an op or a chain that need a value once they're wired: its parameters and the
   * inputs it can go without. Template's slots have a rule of their own for no value
   */
  function wiredPorts(sheet: BmSheet, node: BmUiNode): string[] {
    if (node.kind !== 'op' && node.kind !== 'chain') return [];
    const spec = node.kind === 'op' ? specOf(node.op) : undefined;
    return edgesInto(sheet.edges, node.id)
      .map(edge => edge.to.port)
      .filter(
        port =>
          !(node.kind === 'op' && node.op === TEMPLATE_OP) &&
          !spec?.inputs.some(input => input.id === port && input.absentWhenFailed)
      );
  }

  /** What `missingInput` is asked of: a node, or one port or output of it. `key`: its answer's */
  interface Asked {
    node: BmUiNode | undefined;
    port?: string;
    output?: string;
    key: string;
  }

  /** A walk up the wires that asks `missingInput` of the nodes before */
  type Missing<R> = Generator<Asked, R, string | null>;

  function asked(sheet: BmSheet, id: string, output?: string, port?: string): Asked {
    const node = nodeIn(sheet.nodes, id);
    const key = JSON.stringify([id, port ?? null, node?.kind === 'chain' ? output : null]);
    return { node, port, output, key };
  }

  type KnownFacts = ValueFacts & Required<Pick<ValueFacts, 'known'>>;

  const withKnown = (facts: ValueFacts): KnownFacts => ({
    ...facts,
    known: facts.known ?? new Map<string, string | null>(),
  });

  function walkMissing(sheet: BmSheet, first: Missing<string | null>, facts: KnownFacts) {
    return walkDeep(
      first,
      asks => missingWalk(sheet, asks, facts),
      ({ key }) => facts.known.get(key)
    );
  }

  /** What another walk that asks `missingInput` gives */
  function answer<R>(sheet: BmSheet, facts: ValueFacts, ask: (facts: KnownFacts) => Missing<R>): R {
    const all = withKnown(facts);
    let given!: R;
    const first = function* (): Missing<null> {
      given = yield* ask(all);
      return null;
    };
    walkMissing(sheet, first(), all);
    return given;
  }

  /** A chain's ports with nothing in them: a needed input with no wire, or a wire that brings nothing */
  function emptyPorts(
    sheet: BmSheet,
    node: Extract<BmUiNode, { kind: 'chain' }>,
    facts: ValueFacts = {}
  ): string[] {
    return answer(sheet, facts, all => emptyPortsWalk(sheet, node, all));
  }

  function* emptyPortsWalk(
    sheet: BmSheet,
    node: Extract<BmUiNode, { kind: 'chain' }>,
    facts: ValueFacts
  ): Missing<string[]> {
    const needed = chainPorts(node.definition)
      .inputs.filter(p => !p.default)
      .map(p => p.port);
    const promoted = facts.promoted?.(node.id) ?? [];
    const empty: string[] = [];
    for (const port of new Set([...needed, ...wiredPorts(sheet, node), ...promoted]))
      if (
        promoted.includes(port) ||
        (yield* wireEmptyWalk(sheet, edgeTo(sheet.edges, { node: node.id, port }), facts))
      )
        empty.push(port);
    return empty;
  }

  /** Whether a chain's port has nothing wired into it and a default to take */
  function defaulted(sheet: BmSheet, node: BmUiNode, port: string): boolean {
    return (
      node.kind === 'chain' &&
      !edgeTo(sheet.edges, { node: node.id, port }) &&
      chainPorts(node.definition).inputs.some(p => p.port === port && !!p.default)
    );
  }

  /**
   * Whether a wire brings no value to its port. Every reader asks this one question: an op's
   * inputs and parameters, a chain's ports, a view, a Check's letter, a Report's slot
   */
  function wireEmpty(sheet: BmSheet, edge: BmEdge, facts: ValueFacts = {}): boolean {
    return answer(sheet, facts, all => wireEmptyWalk(sheet, edge, all));
  }

  /** `wireEmpty`, and so is a port with no wire */
  function* wireEmptyWalk(
    sheet: BmSheet,
    edge: BmEdge | undefined,
    facts: ValueFacts
  ): Missing<boolean> {
    if (!edge) return true;
    // A newer BinEye's converter on the wire: this build doesn't run it
    if (edge.converter?.raw) return true;
    const from = nodeIn(sheet.nodes, edge.from.node);
    // From a bypassed node's other output (Query's count)
    const pair = passingPair(from);
    if (pair && edge.from.port !== pair.to) return true;
    if (leftOutAt(sheet, edge.from)) return true;
    if ((yield asked(sheet, edge.from.node, edge.from.port)) !== null) return true;
    // A Tree monitor's pin with no value (not in this data, no data, a wrong kind, several
    // matches): its wire stays and gives what an unwired input gives
    if (from?.kind === 'monitor.tree') return facts.pin?.(from.id, edge.from.port) === false;
    if (isRequestNode(from)) return facts.reply?.(from.id, edge.from.port) === false;
    if (from?.kind === 'variables') return outputText(from, edge.from.port) === null;
    if (from?.kind !== 'chain' || pair) return false;
    const chain = sheet.chains?.graph[from.definition.hash];
    return !!chain && emptyOutputs(sheet, chain, [], !!from.repeat).has(edge.from.port);
  }

  /**
   * The first input or wired parameter of a node that has no value: a required input with no wire,
   * or a wire that brings none (a source without data: no file chosen, a link that's missing or
   * waits for approval; a node this build doesn't know; or a node missing an input). null when every
   * one has a value. A parameter with no wire has the value typed on it. A chain's outputs can be
   * made from different ports: the answer is `output`'s, or its first output's
   */
  function missingInput(
    sheet: BmSheet,
    nodeId: string,
    facts: ValueFacts = {},
    /** `port` asks of this one port of the node, a Check's letter or a parameter, and no other */
    { port, output }: { port?: string; output?: string } = {}
  ): string | null {
    const asks = asked(sheet, nodeId, output, port);
    const found = facts.known?.get(asks.key);
    if (found !== undefined) return found;
    const all = withKnown(facts);
    return walkMissing(sheet, missingWalk(sheet, asks, all), all);
  }

  function* missingWalk(
    sheet: BmSheet,
    { node, key, port, output }: Asked,
    facts: KnownFacts
  ): Missing<string | null> {
    const { known } = facts;
    // Met again on its own way up, in a loop
    known.set(key, null);
    const missing = node ? yield* missingOf(sheet, node, facts, port, output) : null;
    known.set(key, missing);
    return missing;
  }

  /** The port that each output of a node waits on, or null for one that has a value (a chain's) */
  function waits(sheet: BmSheet, nodeId: string, facts: ValueFacts): (string | null)[] {
    const node = nodeIn(sheet.nodes, nodeId);
    const outputs = node?.kind === 'chain' ? chainPorts(node.definition).outputs : [];
    if (!outputs.length) return [missingInput(sheet, nodeId, facts)];
    const known = facts.known ?? new Map<string, string | null>();
    return outputs.map(({ port }) =>
      missingInput(sheet, nodeId, { ...facts, known }, { output: port })
    );
  }

  /** The first port a node waits on, whichever of its outputs needs it */
  function waitsOn(sheet: BmSheet, nodeId: string, facts: ValueFacts = {}): string | null {
    return waits(sheet, nodeId, facts).find(port => port !== null) ?? null;
  }

  /** Nothing of a node runs: each of its outputs waits on a port */
  function allWait(sheet: BmSheet, nodeId: string, facts: ValueFacts = {}): boolean {
    return waits(sheet, nodeId, facts).every(port => port !== null);
  }

  function* missingOf(
    sheet: BmSheet,
    node: BmUiNode,
    facts: ValueFacts,
    onlyPort: string | undefined,
    output: string | undefined
  ): Missing<string | null> {
    const { source = () => true, boundary = () => true, promoted } = facts;
    if (node.kind === 'file' || node.kind === 'input' || node.kind === 'input.list')
      return source(node.source) ? null : FILE_OUT;
    if (node.kind === 'input.number') return facts.number?.(node) === false ? FILE_OUT : null;
    if (isRequestNode(node) && onlyPort === undefined)
      return facts.reply?.(node.id) === false ? FILE_OUT : null;
    if (node.kind === 'chainInput') return boundary(node.id) ? null : FILE_OUT;
    if (node.kind === 'chainOutput' && onlyPort === undefined) return null;
    if (node.kind === 'opaque') return FILE_OUT;
    const empty = (port: string) =>
      wireEmptyWalk(sheet, edgeTo(sheet.edges, { node: node.id, port }), facts);
    if (onlyPort !== undefined)
      return (yield* empty(onlyPort)) || promoted?.(node.id).includes(onlyPort) ? onlyPort : null;
    // The Check monitor's outputs always have a value: a row without one counts as not passed
    if (node.kind === 'monitor.check' || node.kind === 'tree') return null;
    // Bypassed (an op, or a chain): only the input it passes on, or the default of a chain's
    const pair = passingPair(node);
    if (pair)
      return (yield* empty(pair.from)) && !defaulted(sheet, node, pair.from) ? pair.from : null;
    if (node.kind === 'chain') return yield* waitedPort(sheet, node, facts, output);
    const inputs =
      node.kind === 'monitor.diff'
        ? [DIFF_A, DIFF_B]
        : // A Reroute has a value when its input does; with nothing on its input, what it
          // feeds waits, as for an unplugged input
          node.kind === 'reroute' ||
            node.kind === 'monitor.hex' ||
            node.kind === 'monitor.text' ||
            node.kind === 'monitor.tree' ||
            node.kind === 'monitor.entropy' ||
            node.kind === 'monitor.image' ||
            node.kind === 'monitor.save'
          ? [MONITOR_IN]
          : node.kind === 'op'
            ? (specOf(node.op)?.inputs ?? []).filter(p => !p.optional).map(p => p.id)
            : [];
    for (const port of new Set([...inputs, ...wiredPorts(sheet, node)]))
      if (yield* empty(port)) return port;
    return promoted?.(node.id)[0] ?? null;
  }

  /** The port a chain's output waits on, or null: one of its empty ports, when it's made from it */
  function* waitedPort(
    sheet: BmSheet,
    node: Extract<BmUiNode, { kind: 'chain' }>,
    facts: ValueFacts,
    output: string | undefined
  ): Missing<string | null> {
    const ports = yield* emptyPortsWalk(sheet, node, facts);
    if (!ports.length) return null;
    const chain = sheet.chains?.graph[node.definition.hash];
    const lifted = emptyLift(sheet, node.id, ports);
    if (lifted !== null) return lifted;
    const asked = output ?? chainPorts(node.definition).outputs[0]?.port;
    if (!chain || asked === undefined) return ports[0];
    const waits = (empty: readonly string[]) =>
      emptyOutputs(sheet, chain, empty, !!node.repeat).has(asked);
    if (!waits(ports) || waits([])) return null;
    return ports.find(port => waits([port])) ?? ports[0];
  }

  /**
   * A chain run per item with nothing in any of the ports its lists come into has no items to run
   * on: the first of them, or null. `empty`: its ports with nothing in them
   */
  function emptyLift(sheet: FlowSheet, node: string, empty: readonly string[]): string | null {
    const { typing: flow } = flowOf(sheet, node);
    const lifted = flow?.ok ? flow.liftedPorts : [];
    return lifted.length && lifted.every(port => empty.includes(port)) ? lifted[0] : null;
  }

  const hasDefault = (chain: BmChain, port: string): boolean =>
    Object.values(chain.nodes).some(
      n => n.type === 'chainInput' && n.port === port && !!(n.default || n.defaultFrom)
    );

  const outputsMemo = new WeakMap<BmChain, Map<string, ReadonlySet<string>>>();

  /**
   * The outputs of a chain that have no value when these of its ports have none, by what the
   * definition makes each from, as the engine runs it (group.cpp, `Compiler`)
   */
  function emptyOutputs(
    sheet: Pick<BmSheet, 'chains'>,
    chain: BmChain,
    ports: readonly string[],
    repeats: boolean
  ): ReadonlySet<string> {
    let memo = outputsMemo.get(chain);
    if (!memo) outputsMemo.set(chain, (memo = new Map()));
    const key = JSON.stringify([repeats, ...[...ports].sort()]);
    const found = memo.get(key);
    if (found) return found;
    const wires = new Map(chain.wires.map(wire => [wire.to, wire.from]));
    const given = new Map<string, boolean>();
    /** Whether an inner node's output, `node.port`, has none */
    const empty = (end: string): boolean =>
      given.get(end) ?? walkDeep(emptyWalk(end), emptyWalk, from => given.get(from));
    function* emptyWalk(end: string): DeepWalk<string, boolean> {
      given.set(end, false);
      const dot = end.lastIndexOf('.');
      const value = yield* without(end.slice(0, dot), end.slice(dot + 1));
      given.set(end, value);
      return value;
    }
    function* wireInto(to: string): Generator<string, boolean | null, boolean> {
      const from = wires.get(to);
      return from === undefined ? null : yield from;
    }
    function* without(id: string, port: string): DeepWalk<string, boolean> {
      const node = chain.nodes[id];
      if (!node || node.type === 'input') return false;
      if (node.type === 'chainInput') return ports.includes(node.port);
      const promoted = chain.params
        .filter(({ id: param }) => ports.includes(param))
        .flatMap(({ targets }) => targets)
        .flatMap(target => (target.startsWith(`${id}.`) ? [target.slice(id.length + 1)] : []));
      const stopped = [...(node.noValue ?? []), ...promoted];
      if (node.type === 'chain') {
        const inner = sheet.chains?.graph[node.chain];
        if (!inner) return false;
        if (node.bypass) {
          const pair = enginePair(inner);
          if (!pair || port !== pair.to) return false;
          if (stopped.includes(pair.from)) return true;
          return (yield* wireInto(`${id}.${pair.from}`)) ?? !hasDefault(inner, pair.from);
        }
        const nothing = new Set(stopped);
        for (const n of Object.values(inner.nodes)) {
          if (n.type !== 'chainInput') continue;
          if ((yield* wireInto(`${id}.${n.port}`)) ?? !hasDefault(inner, n.port))
            nothing.add(n.port);
        }
        for (const p of inner.params) if (yield* wireInto(`${id}.${p.id}`)) nothing.add(p.id);
        const around = definitionOfProjection(chain)?.sheet;
        if (around && emptyLift(around, id, [...nothing]) !== null) return true;
        return emptyOutputs(sheet, inner, [...nothing], !!node.repeat).has(port);
      }
      const spec = specOf(node.op);
      if (!spec) return false;
      if (node.bypass) {
        const pair = bypassPair(spec);
        if (!isBypassPair(pair) || port !== pair.to) return false;
        return (yield* wireInto(`${id}.${pair.from}`)) !== false;
      }
      const goesOn = new Set(spec.inputs.flatMap(p => (p.absentWhenFailed ? [p.id] : [])));
      if (stopped.some(to => !goesOn.has(to))) return true;
      for (const p of spec.inputs)
        if (!goesOn.has(p.id) && ((yield* wireInto(`${id}.${p.id}`)) ?? !p.optional)) return true;
      for (const p of spec.params) if (p.port && (yield* wireInto(`${id}.${p.id}`))) return true;
      return false;
    }
    const outputs = new Set(
      chain.outputs.flatMap(({ port, from }) => (!from || empty(from) ? [port] : []))
    );
    // Each pass of a repeat needs both ends of its pair
    const pair = repeats ? enginePair(chain) : null;
    if (pair && (ports.includes(pair.from) || outputs.has(pair.to)))
      for (const { port } of chain.outputs) outputs.add(port);
    memo.set(key, outputs);
    return outputs;
  }

  return {
    portsOf,
    portOf,
    flowOf,
    outputTypeOf,
    leftOutAt,
    typeKnown,
    unknownEnd,
    neededConverter,
    converterOf,
    missingInput,
    waitsOn,
    allWait,
    wireEmpty,
    emptyPorts,
    passingPair,
  };
}

import type { Edge, PortRef } from '../../../format/words';
import type { OpSpec } from '../op-spec';
import { isList, itemOf, listOf, typing, type Typing } from '../list-types';
import { bypassRules } from './bypass';
import { edgesInto, edgeTo, nodeIn } from './lookup';
import { chainPorts, promotedParams } from './chain-interface';
import { CHECK_FAILURES, CHECK_PASSED, nextLetter } from './check';
import { nodeSpec, TEMPLATE_OP, templateSlotOf, templateSlotWord } from './template';
import { REPORT_HTML, reportMarkdown, reportPortId } from './report-markdown';
import { treeOutline, treeSockets, treePorts, TREE_SLOTS_MAX } from './tree-rows';
import { converterOpFor, converterRules, typeGiven, type ActiveConverter } from './converters';
import {
  DIFF_A,
  DIFF_B,
  DIFF_CHANGES,
  DIFF_PATCH,
  DIFF_SAME,
  FILE_OUT,
  MONITOR_IN,
  type BmUiNode,
  type BmSheet,
  type BmEdge,
  type ConverterOp,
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

export type FlowSheet = Pick<BmSheet, 'nodes' | 'edges'>;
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
      case 'monitor.text':
        return [{ id: MONITOR_IN, direction: 'in', type: 'any' }];
      // The Entropy view and the Image view: bytes in (a text as its UTF-8 bytes)
      case 'monitor.entropy':
      case 'monitor.image':
      case 'monitor.save':
        return [{ id: MONITOR_IN, direction: 'in', type: 'bytes' }];
      case 'monitor.tree':
        // A record in; each pin a port out, by the pin's id
        return [
          { id: MONITOR_IN, direction: 'in', type: 'record', accepts: ['list'] },
          ...node.pins.map(p => ({ id: p.id, direction: 'out' as const, type: p.type })),
        ];
      case 'tree': {
        const used = new Set(treePorts(node.rows).map(port => port.id));
        return [
          ...treeSockets(treeOutline(node.rows)).map(p => ({
            id: p.id,
            direction: 'in' as const,
            type: p.role === 'name' ? 'bytes' : 'any',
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
          { id: DIFF_A, direction: 'in', type: 'any' },
          { id: DIFF_B, direction: 'in', type: 'any' },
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
  function flowOf(sheet: FlowSheet, nodeId: string, seen = new Set<string>()): NodeFlow {
    const memo = memoOf(sheet);
    const known = memo.get(nodeId);
    if (known) return known;
    const node = nodeIn(sheet.nodes, nodeId);
    const fixed: NodeFlow = { typing: null, outputs: {} };
    if (!node || seen.has(nodeId)) return fixed;
    seen.add(nodeId);
    for (const p of portsOf(node)) if (p.direction === 'out') fixed.outputs[p.id] = p.type;
    // The Reroute: its output carries whatever feeds its input; with nothing on it, `any`
    if (node.kind === 'reroute') {
      const e = edgeTo(sheet.edges, { node: nodeId, port: 'in' });
      fixed.outputs.out = e ? outputTypeOf(sheet, e.from, seen) : 'any';
      if (e && !typeKnown(sheet, e.from, seen)) fixed.unknown = new Set(['out']);
      memo.set(nodeId, fixed);
      return fixed;
    }
    // A Tree view on a list: each pin is an item, of the list's item type
    if (node.kind === 'monitor.tree') {
      const e = edgeTo(sheet.edges, { node: nodeId, port: MONITOR_IN });
      const item = e ? itemOf(outputTypeOf(sheet, e.from, seen)) : null;
      if (item) for (const p of node.pins) fixed.outputs[p.id] = item;
      if (e && !typeKnown(sheet, e.from, seen)) fixed.unknown = new Set(node.pins.map(p => p.id));
    }
    if (node.kind === 'chain') {
      const flow = chainFlow(sheet, node, fixed, seen);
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
      if (!typeKnown(sheet, e.from, seen)) {
        unsure.add(e.to.port);
        continue;
      }
      const carried = outputTypeOf(sheet, e.from, seen);
      const port = portsOf(node).find(p => p.id === e.to.port && p.direction === 'in');
      const op = converterOpFor(carried, port?.type, port?.accepts);
      inputs[e.to.port] = typeGiven(carried, op && activeConverter(e, op));
    }
    const t = typing(spec, inputs, node.params);
    const flow: NodeFlow = { typing: t, outputs: t.ok ? { ...t.outputs } : fixed.outputs };
    // Bypassed: the pair's output is what its input gets, a list or not
    const pair = passingPair(node);
    if (pair && inputs[pair.from] !== undefined) flow.outputs[pair.to] = inputs[pair.from];
    const unknown = spec.outputs.filter(o => o.typeOf && unsure.has(o.typeOf)).map(o => o.id);
    if (pair && unsure.has(pair.from)) unknown.push(pair.to);
    if (unknown.length) flow.unknown = new Set(unknown);
    memo.set(nodeId, flow);
    return flow;
  }

  /**
   * A chain instance's flow (bitsmixer-chains.md 3.2), the lifting rule at its ports: a list into a
   * single-value Chain input or a wired promoted parameter runs the whole chain per item, and every
   * output gives a list; an output that's a list or a record per item is refused, as for an op. A
   * bypassed instance's pair gives what its input gets.
   */
  function chainFlow(
    sheet: FlowSheet,
    node: Extract<BmUiNode, { kind: 'chain' }>,
    fixed: NodeFlow,
    seen: Set<string>
  ): NodeFlow {
    const ports = portsOf(node);
    const inputs: Record<string, string> = {};
    const liftedPorts: string[] = [];
    const unsure = new Set<string>();
    for (const e of edgesInto(sheet.edges, node.id)) {
      if (!typeKnown(sheet, e.from, seen)) {
        unsure.add(e.to.port);
        continue;
      }
      const carried = outputTypeOf(sheet, e.from, seen);
      const port = ports.find(p => p.id === e.to.port && p.direction === 'in');
      const op = converterOpFor(carried, port?.type, port?.accepts);
      inputs[e.to.port] = typeGiven(carried, op && activeConverter(e, op));
      if (port && !isList(port.type) && itemOf(carried) !== null) liftedPorts.push(e.to.port);
    }
    const outputs: Record<string, string> = { ...fixed.outputs };
    let t: Typing = { ok: true, lifted: liftedPorts.length > 0, liftedPorts, outputs };
    if (liftedPorts.length) {
      for (const o of chainPorts(node.definition).outputs) {
        if (isList(o.valueType) || o.valueType === 'record') {
          t = { ok: false, error: isList(o.valueType) ? 'listOfLists' : 'listOfRecords' };
          break;
        }
        outputs[o.port] = listOf(o.valueType);
      }
    }
    const pair = passingPair(node);
    if (pair && inputs[pair.from] !== undefined) outputs[pair.to] = inputs[pair.from];
    return {
      typing: t,
      outputs: t.ok ? outputs : fixed.outputs,
      ...(pair && unsure.has(pair.from) ? { unknown: new Set([pair.to]) } : {}),
    };
  }

  /** The type an output port gives in this sheet (`flowOf`) */
  function outputTypeOf(sheet: FlowSheet, from: PortRef, seen?: Set<string>): string {
    return flowOf(sheet, from.node, seen).outputs[from.port] ?? 'bytes';
  }

  /**
   * Whether this build can tell the type an output gives: not an opaque node's, an op's it doesn't
   * have, a port's a newer version added, nor what gives on the value of one (a reroute, First)
   */
  function typeKnown(sheet: FlowSheet, from: PortRef, seen?: Set<string>): boolean {
    const { outputs, unknown } = flowOf(sheet, from.node, seen);
    return from.port in outputs && !unknown?.has(from.port);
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

  /** Whether an output of a chain has nothing inside that gives it a value */
  function emptyOutput(sheet: BmSheet, from: PortRef): boolean {
    const node = nodeIn(sheet.nodes, from.node);
    if (node?.kind !== 'chain') return false;
    const output = sheet.chains?.graph[node.definition.hash]?.outputs.find(
      ({ port }) => port === from.port
    );
    return !!output && !output.from;
  }

  /**
   * The first input or wired parameter of a node that has no value: a required input with no wire,
   * or a wire from a node that has none itself (a source without data: no file chosen, a link that's
   * missing or waits for approval; a node this build doesn't know; or a node missing an input). null
   * when every one has a value. A parameter with no wire has the value typed on it.
   */
  function missingInput(
    sheet: BmSheet,
    nodeId: string,
    seen = new Set<string>(),
    hasValue: (source: string | null) => boolean = () => true,
    pinHasValue: (tree: string, pin: string) => boolean = () => true,
    /** A Chain input's value inside an instance (its port's wire, else its default) */
    boundaryHasValue: (node: string) => boolean = () => true,
    /** Asks of this one port of the node, a Check's letter or a parameter, and no other */
    onlyPort?: string,
    /**
     * The answers found so far, by node, for asking of many nodes of one sheet whose values don't
     * change: each walk would go all the way up again
     */
    known?: Map<string, string | null>
  ): string | null {
    if (!known || onlyPort !== undefined)
      return missingOf(sheet, nodeId, seen, hasValue, pinHasValue, boundaryHasValue, onlyPort);
    const found = known.get(nodeId);
    if (found !== undefined) return found;
    const first = !seen.has(nodeId);
    const missing = missingOf(
      sheet,
      nodeId,
      seen,
      hasValue,
      pinHasValue,
      boundaryHasValue,
      onlyPort,
      known
    );
    if (first) known.set(nodeId, missing);
    return missing;
  }

  function missingOf(
    sheet: BmSheet,
    nodeId: string,
    seen: Set<string>,
    hasValue: (source: string | null) => boolean,
    pinHasValue: (tree: string, pin: string) => boolean,
    boundaryHasValue: (node: string) => boolean,
    onlyPort?: string,
    known?: Map<string, string | null>
  ): string | null {
    if (seen.has(nodeId)) return null;
    seen.add(nodeId);
    const node = nodeIn(sheet.nodes, nodeId);
    if (!node) return null;
    if (node.kind === 'file' || node.kind === 'input' || node.kind === 'input.list')
      return hasValue(node.source) ? null : FILE_OUT;
    if (node.kind === 'input.number') return null;
    if (node.kind === 'chainInput') return boundaryHasValue(node.id) ? null : FILE_OUT;
    if (node.kind === 'chainOutput') return null;
    if (node.kind === 'opaque') return FILE_OUT;
    // The Check monitor's outputs always have a value: a row without one counts as not passed
    if ((node.kind === 'monitor.check' && onlyPort === undefined) || node.kind === 'tree')
      return null;
    // Bypassed (an op, or a chain): only the input it passes on
    const pair = passingPair(node);
    const inputs =
      onlyPort !== undefined
        ? [onlyPort]
        : node.kind === 'monitor.diff'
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
            : pair
              ? [pair.from]
              : node.kind === 'chain'
                ? chainPorts(node.definition)
                    .inputs.filter(
                      p => !p.default || edgeTo(sheet.edges, { node: nodeId, port: p.port })
                    )
                    .map(p => p.port)
                : node.kind === 'op'
                  ? (specOf(node.op)?.inputs ?? []).filter(p => !p.optional).map(p => p.id)
                  : [];
    const ports = pair || onlyPort !== undefined ? inputs : [...inputs, ...wiredPorts(sheet, node)];
    for (const port of new Set(ports)) {
      const edge = edgeTo(sheet.edges, { node: nodeId, port });
      if (!edge) return port;
      // From a bypassed node's other output (Query's count): no value, as an unwired input
      const fromPair = passingPair(nodeIn(sheet.nodes, edge.from.node));
      if (fromPair ? edge.from.port !== fromPair.to : emptyOutput(sheet, edge.from)) return port;
      // A newer BinEye's converter on the wire: this build doesn't run it
      if (edge.converter?.raw) return port;
      if (
        missingInput(
          sheet,
          edge.from.node,
          seen,
          hasValue,
          pinHasValue,
          boundaryHasValue,
          undefined,
          known
        ) !== null
      )
        return port;
      // A Tree monitor's pin with no value (not in this data, no data, a wrong kind, several
      // matches): its wire stays and gives what an unwired input gives
      const from = nodeIn(sheet.nodes, edge.from.node);
      if (from?.kind === 'monitor.tree' && !pinHasValue(from.id, edge.from.port)) return port;
    }
    return null;
  }

  return {
    portsOf,
    flowOf,
    outputTypeOf,
    typeKnown,
    unknownEnd,
    neededConverter,
    converterOf,
    missingInput,
    passingPair,
  };
}

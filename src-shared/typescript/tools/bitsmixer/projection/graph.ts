import type { PortRef } from '../../../format/words';
import type { BmChain, BmGraph, BmInputValue, BmNode, BmRefused, BmWire } from '../client/types';
import { encodingOf } from '../encodings/encodings';
import { isList, itemOf, type NoListOf, type Typing } from '../list-types';
import { chainPorts } from './chain-interface';
import { portRules, type FlowSheet, type OpLookup } from './ports';
import { engineRepeat } from './repeat-form';
import {
  COUNTS_TYPE,
  FILE_OUT,
  MONITOR_IN,
  TEXT_AUTO,
  type BmEdge,
  type BmSheet,
  type CheckMonitorNode,
  type DiffMonitorNode,
  type NumberInputNode,
  type TreeMonitorNode,
} from './sheet';
import {
  archiveDetectId,
  detectId,
  detectJsonId,
  entropyId,
  frequencyId,
  IMAGE_OPS,
  imageOpId,
  lineIndexId,
  recordJsonId,
  textDetectId,
  treeDetectId,
  templateDetectId,
  checkNodeId,
  completeNodeId,
  copyNodeId,
  pinNodeId,
  queryProbeId,
  variableTextId,
  viewItemId,
  type CopyProbe,
  type ImageOp,
  type PinDraft,
} from './hidden-ids';
import { numberInputHex } from './number-input';
import { secretInput, type SecretOf } from './secret';
import { outputGiven, withNames } from './variables';
import { isRequestNode, replyEnd } from './request';
import { addReply, addSentTexts, type ReplyValues } from './request-graph';
import { listIndexOf } from './list-index';
import { edgeTo, nodeIn } from './lookup';
import { checkGraph, checkOutputEnd, isCheckQuery, type CheckGraph } from './check';
import {
  diffGraph,
  diffOutputEnd,
  diffPatchId,
  diffPickId,
  diffPlan,
  diffValueKind,
  type PatchNames,
} from './diff';
import { converterId, converterOutput, passesThrough, typeGiven } from './converters';
import type { UnreadText } from './inline-data';
import { addListProducer, LIST_LINES_OP } from './list-producer';
import { TEMPLATE_OP, templateEnginePort, templateRules, templateSlotOf } from './template';
import { TREE_ROWS_OP } from './tree-rows';
import { treeProducer } from './tree-producer';
import { REPORT_HTML, reportMarkdown, reportPortId } from './report-markdown';
import {
  readReportView,
  reportTextViewId,
  reportViewId,
  type ReportViewSettings,
} from './report-view-options';

export const REPORT_FORMATS = ['json', 'yaml', 'xml', 'csv', 'toml'] as const;
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export function reportFormatNode(node: string, port: string, format: ReportFormat): string {
  return `${node}~report~${port}~${format}`;
}

export function reportDetectNode(node: string, port: string): string {
  return `${node}~report~${port}~detect`;
}

/** Item at: a Text view's item of a list, a pin on a list's row */
export const ITEM_AT_OP = 'list.shape.item-at';

/** The Entropy view's ops */
export const ENTROPY_OP = 'analyse.bytes.entropy';
export const FREQUENCY_OP = 'analyse.bytes.frequency';

const DECODE_OP = 'text.encoding.decode';
const DETECT_OP = 'text.encoding.detect';
const FORMAT_JSON_OP = 'format.json.format';

const IMAGE_LIST = 'list<image>';
/** The monitors that show one item of a list of images, or save it */
const ITEM_VIEWS: ReadonlySet<string> = new Set([
  'monitor.image',
  'monitor.hex',
  'monitor.entropy',
]);

export const ARCHIVE_DETECT_OP = 'compress.archive.detect';
const ARCHIVE_OPS = new Set(['compress.archive.list', 'compress.archive.extract']);

/** What a newline is for the line index, in an encoding */
export function lineUnit(encoding: string): string {
  switch (encodingOf(encoding)?.kind) {
    case 'utf-16le':
      return 'utf16le';
    case 'utf-16be':
      return 'utf16be';
    case 'utf-32le':
      return 'utf32le';
    case 'utf-32be':
      return 'utf32be';
    default:
      return 'byte';
  }
}

interface ProjectionOptions {
  drafts?: Record<string, PinDraft>;
  probes?: Record<string, CopyProbe>;
  queries?: Record<string, readonly string[]>;
  completes?: Record<string, string>;
  steps?: Record<string, number>;
  checks?: Map<string, CheckGraph>;
  detected?: Record<string, string>;
  /** The Diff monitors whose view copies or saves its patch, and the names it has there */
  patches?: Record<string, PatchNames>;
  outputs?: BmChain['outputs'];
  /** What a Number is now, a linked one with its link's; null while that has no number */
  numberOf?: (node: NumberInputNode) => NumberInputNode | null;
  /** What the secrets are, for the engine alone; one without a value says so to what it feeds */
  secretOf?: SecretOf;
  /** The reply each Request has here; undefined for one that has none */
  replyOf?: (request: string) => ReplyValues | undefined;
}

function usedDefinitions(
  nodes: BmGraph['nodes'],
  catalogue: Record<string, BmChain> | undefined
): Record<string, BmChain> {
  const used: Record<string, BmChain> = Object.create(null);
  const visit = (scope: BmChain['nodes']) => {
    for (const node of Object.values(scope)) {
      if (node.type !== 'chain' || node.chain in used) continue;
      const definition = catalogue?.[node.chain];
      if (!definition) continue;
      used[node.chain] = definition;
      visit(definition.nodes);
    }
  };
  visit(nodes);
  return used;
}

/** What the engine reads of a source; null for one that has no value */
export type ValueOf = (source: string | null) => BmInputValue | UnreadText | null;

export function graphProjection(specOf: OpLookup) {
  const {
    flowOf,
    portOf,
    portsOf,
    outputTypeOf,
    leftOutAt,
    typeKnown,
    wireEmpty,
    converterOf,
    passingPair,
  } = portRules(specOf);
  /**
   * The engine's graph of a sheet; `valueOf` gives a source's engine value (the source store's)
   *
   * A Reroute is never in the engine's graph: a wire that arrives at its input leaves
   * from its output, so `engineEndOf` walks a wire's start back through the reroutes it passed and
   * the graph carries one wire from the real source to the real receiver. The converter chip of a
   * wire belongs to the segment its receiver ends on, and comes along with the resolved wire.
   */
  function projectGraph(
    given: BmSheet,
    valueOf: ValueOf,
    options: ProjectionOptions = {}
  ): BmGraph {
    const sheet = withNames(given);
    const { nodes } = sheet;
    let typed: FlowSheet = sheet;
    for (;;) {
      const { graph, stopped } = projectOnce(sheet, typed, valueOf, options);
      const edges = sheet.edges.filter(edge => !stopped.has(edge));
      const next = { nodes, edges };
      if (
        edges.length === typed.edges.length ||
        !edges.some(
          ({ from }) =>
            !typeKnown(sheet, from) || outputTypeOf(next, from) !== outputTypeOf(sheet, from)
        )
      )
        return graph;
      typed = next;
    }
  }

  /** All of a reply is as large as it, and each change of the graph goes through all that it holds */
  const withoutUnused = ({ edges }: BmSheet, request: string, reply: ReplyValues): ReplyValues => {
    const isRead = (port: string) =>
      edges.some(({ from }) => from.node === request && from.port === port);
    return {
      ...reply,
      ...(!isRead('raw') && { raw: undefined }),
      ...(!isRead('redirects') && { redirects: undefined }),
    };
  };

  /**
   * `typed` is the sheet with the wires that the engine's graph has: a list that never comes makes
   * what it feeds give single values there, where the sheet still has lists. The engine refuses the
   * whole graph for one wire of a type its port doesn't take, so `stopped` has the wires left out
   */
  function projectOnce(
    sheet: BmSheet,
    typed: FlowSheet,
    valueOf: ValueOf,
    {
      drafts = {},
      probes = {},
      queries = {},
      completes = {},
      steps = {},
      checks,
      detected = {},
      patches = {},
      outputs,
      numberOf = node => node,
      secretOf = () => undefined,
      replyOf = () => undefined,
    }: ProjectionOptions
  ): { graph: BmGraph; stopped: ReadonlySet<BmEdge> } {
    if (outputs) outputs.length = 0;
    const stopped = new Set<BmEdge>();
    /** Whether an output has another type in the engine than on the sheet */
    const drifts = (from: PortRef) =>
      typed !== sheet && outputTypeOf(typed, from) !== outputTypeOf(sheet, from);
    const nodes: Record<string, BmNode> = {};
    const wires: BmWire[] = [];
    const treeSlots = new Map<string, ReadonlyMap<string, string>>();
    const boundaryIds = new Set(sheet.nodes.filter(n => n.kind === 'chainInput').map(n => n.id));
    for (const n of sheet.nodes) {
      if (n.kind === 'op') {
        const spec = specOf(n.op);
        nodes[n.id] = {
          type: 'op',
          op: n.op,
          ...(spec ? { opVersion: spec.version } : {}),
          params: { ...n.params },
          ...(n.bypass ? { bypass: true } : {}),
          ...(n.repeat ? { repeat: engineRepeat(n.repeat) } : {}),
        };
      } else if (n.kind === 'chain') {
        nodes[n.id] = {
          type: 'chain',
          chain: n.definition.hash,
          ...(n.raw.bypass ? { bypass: true } : {}),
          ...(n.repeat ? { repeat: engineRepeat(n.repeat) } : {}),
          params: { ...n.params },
          ...(n.raw.limits ? { limits: n.raw.limits } : {}),
        };
      } else if (n.kind === 'file' || n.kind === 'input') {
        const value = valueOf(n.source);
        if (value) nodes[n.id] = 'op' in value ? value : { type: 'input', value };
      } else if (n.kind === 'input.number') {
        // The Number input: its number value, typed
        const number = numberOf(n);
        if (number)
          nodes[n.id] = {
            type: 'input',
            value: { hex: numberInputHex(number), valueType: 'number' },
          };
      } else if (n.kind === 'secret') {
        nodes[n.id] = secretInput(n, secretOf(n.name));
      } else if (n.kind === 'variables') {
        for (const { from } of sheet.edges) {
          const given = from.node === n.id ? outputGiven(n, from.port) : null;
          if (!given) continue;
          const id = variableTextId(n.id, from.port);
          nodes[id] =
            'secret' in given
              ? secretInput({ name: given.secret, form: 'text' }, secretOf(given.secret))
              : { type: 'input', value: { text: given.text, valueType: 'text' } };
        }
      } else if (isRequestNode(n)) {
        const reply = replyOf(n.id);
        if (reply) addReply(nodes, wires, n.id, withoutUnused(sheet, n.id, reply), specOf);
      } else if (n.kind === 'monitor.report') {
        nodes[n.id] = { type: 'input', value: { pending: 'report', valueType: 'text' } };
      } else if (n.kind === 'tree') {
        const { template, slots } = treeProducer(n.rows);
        const spec = specOf(TREE_ROWS_OP);
        nodes[n.id] = {
          type: 'op',
          op: TREE_ROWS_OP,
          ...(spec ? { opVersion: spec.version } : {}),
          params: { template },
        };
        treeSlots.set(n.id, slots);
      }
    }
    // The List input: its text a hidden input, read by the internal op list.make.lines,
    // which is the node itself in the engine's graph (so a wire from it is that op's)
    for (const n of sheet.nodes) {
      if (n.kind !== 'input.list') continue;
      const value = valueOf(n.source);
      if (!value) continue;
      if ('op' in value) {
        nodes[n.id] = value;
        continue;
      }
      addListProducer(nodes, wires, {
        owner: n.id,
        producer: n.id,
        value,
        params: { itemType: n.itemType, mark: n.mark, group: n.group, as: n.as },
        version: specOf(LIST_LINES_OP)?.version,
      });
    }
    // Where a sheet's output port is in the engine: its node's, or a pin's hidden op (null while
    // it isn't in the graph)
    const endOf = (from: { node: string; port: string }): string | null => {
      const e = engineEndOf(sheet, from);
      return e && (nodes[e.node] || boundaryIds.has(e.node)) ? `${e.node}.${e.port}` : null;
    };
    // A wire's start; none for a newer BinEye's converter, which this build doesn't run: what it
    // feeds waits as for an unplugged input
    const engineStart = (e: BmEdge) => (e.converter?.raw ? null : endOf(e.from));
    // The same for the page's own nodes, made for the type the sheet has there
    const startOf = (e: BmEdge | undefined) => (e && !drifts(e.from) ? engineStart(e) : null);
    // What a wire gives its port: a converter that runs is a hidden op between its ends
    // (`<to>~conv~<port>`, Decode text or Encode text with the wire's parameters), wired from the
    // wire's start; any other wire, its start (an Encode text at UTF-8 passes the text's bytes on)
    const intoEnd = (e: BmEdge, from = startOf(e)): string | null => {
      if (!from) return null;
      const conv = converterOf(sheet, e);
      if (!conv || passesThrough(conv)) return from;
      const id = converterId(e.to);
      if (!nodes[id]) {
        const spec = specOf(conv.op);
        nodes[id] = {
          type: 'op',
          op: conv.op,
          ...(spec ? { opVersion: spec.version } : {}),
          params: { ...conv.params },
        };
        wires.push({ from, to: `${id}.in` });
      }
      return `${id}.${converterOutput(conv.op)}`;
    };
    // A Tree monitor's pins: a hidden op each, reading the record wired into the
    // monitor; a record pin can feed another monitor, so the monitors are taken until none adds more
    const trees = sheet.nodes.filter((n): n is TreeMonitorNode => n.kind === 'monitor.tree');
    const done = new Set<string>();
    for (let more = true; more; ) {
      more = false;
      for (const t of trees) {
        if (done.has(t.id)) continue;
        const e = edgeTo(sheet.edges, { node: t.id, port: MONITOR_IN });
        const from = startOf(e);
        if (!from) continue;
        done.add(t.id);
        more = true;
        // A Tree view on a list: a pin is an item, Item at with its index; a path
        // that isn't an index has no hidden op (its row says so)
        if (e && isList(outputTypeOf(sheet, e.from))) {
          const spec = specOf(ITEM_AT_OP);
          for (const pin of t.pins) {
            const index = listIndexOf(pin.path);
            if (index === null) continue;
            const id = pinNodeId(t.id, pin.id);
            nodes[id] = {
              type: 'op',
              op: ITEM_AT_OP,
              ...(spec ? { opVersion: spec.version } : {}),
              params: { index },
            };
            wires.push({ from, to: `${id}.in` });
          }
          continue;
        }
        for (const pin of t.pins) {
          // A list pin: the array's items, `record.path.list` with the item type
          const item = itemOf(pin.type);
          const op = item ? 'record.path.list' : `record.path.${pin.type}`;
          const spec = specOf(op);
          const id = pinNodeId(t.id, pin.id);
          nodes[id] = {
            type: 'op',
            op,
            ...(spec ? { opVersion: spec.version } : {}),
            params: {
              path: pin.path,
              ...(pin.first ? { first: true } : {}),
              ...(item ? { itemType: item } : {}),
            },
          };
          wires.push({ from, to: `${id}.in` });
        }
        // A copy from a pin, while it's asked (features/tree/copy.ts): its item's own bytes, or
        // a Query with its path (a built record's item, whose JSON is written from its items)
        const probe = probes[t.id];
        if (probe) {
          const op = probe.query ? 'record.path.query' : 'record.path.bytes';
          const spec = specOf(op);
          nodes[copyNodeId(t.id)] = {
            type: 'op',
            op,
            ...(spec ? { opVersion: spec.version } : {}),
            params: probe.query
              ? { expression: probe.path }
              : { path: probe.path, ...(probe.first ? { first: true } : {}) },
          };
          wires.push({ from, to: `${copyNodeId(t.id)}.in` });
        }
        // A row menu's queries, for their counts
        const qspec = specOf('record.path.query');
        (queries[t.id] ?? []).forEach((expression, k) => {
          const id = queryProbeId(t.id, k);
          nodes[id] = {
            type: 'op',
            op: 'record.path.query',
            ...(qspec ? { opVersion: qspec.version } : {}),
            params: { expression },
          };
          wires.push({ from, to: `${id}.in` });
        });
      }
    }
    // A record's JSON: a hidden Format JSON (minified) on a record output, made once
    const recordJson = (from: string): string => {
      const dot = from.lastIndexOf('.');
      const id = recordJsonId(from.slice(0, dot), from.slice(dot + 1));
      if (!nodes[id]) {
        const fmtSpec = specOf(FORMAT_JSON_OP);
        nodes[id] = {
          type: 'op',
          op: FORMAT_JSON_OP,
          ...(fmtSpec ? { opVersion: fmtSpec.version } : {}),
          params: { style: 'minified', bytesItems: 'base64' },
        };
        wires.push({ from, to: `${id}.in` });
      }
      return id;
    };
    // Whether the engine has a pin's hidden op. Not whether the pin found a value: the engine says
    // that only once it has this graph, and a pin's error goes down the wires to what reads it
    const facts = {
      source: (id: string | null) => valueOf(id) !== null,
      number: (node: NumberInputNode) => numberOf(node) !== null,
      reply: (request: string) => replyOf(request) !== undefined,
      pin: (tree: string, pin: string) => pinNodeId(tree, pin) in nodes,
    };
    // The Check monitors: each checkable row a chain of hidden ops, and the summary
    // whose outputs are the node's; rows that can't be checked are counted, with no ops
    const projectCheck = (c: CheckMonitorNode) => {
      const edgeOf = (letter: string) => edgeTo(sheet.edges, { node: c.id, port: letter });
      const g = checkGraph(
        c,
        {
          type: letter => {
            const e = edgeOf(letter);
            return e ? outputTypeOf(sheet, e.from) : undefined;
          },
          noValue: letter => {
            const e = edgeOf(letter);
            return !!e && (drifts(e.from) || wireEmpty(sheet, e, facts));
          },
        },
        {
          endOf: letter => {
            return startOf(edgeOf(letter));
          },
          versionOf: op => specOf(op)?.version,
        }
      );
      Object.assign(nodes, g.nodes);
      wires.push(...g.wires);
      checks?.set(c.id, g);
    };
    // The Diff monitors: the line diff or the byte diff on the two sides (projection/diff.ts);
    // a record is compared as its JSON
    const projectDiff = (n: DiffMonitorNode) => {
      const plan = diffPlan(n, side => {
        const e = edgeTo(sheet.edges, { node: n.id, port: side });
        const from = startOf(e);
        const kind = e ? diffValueKind(outputTypeOf(sheet, e.from)) : 'other';
        if (!e || !from) return { kind, end: null };
        return { kind, end: kind === 'record' ? `${recordJson(from)}.out` : from };
      });
      const g = diffGraph(n, plan, op => specOf(op)?.version, patches[n.id]);
      Object.assign(nodes, g.nodes);
      wires.push(...g.wires);
    };
    // A Check's or a Diff's outputs can feed another of them, and the wires below read their
    // hidden ops: each is taken here, once the monitors its inputs come from are in the graph
    const ownerOfEnd = new Map<string, string>();
    for (const n of sheet.nodes) {
      if (n.kind === 'monitor.check') ownerOfEnd.set(checkOutputEnd(n.id, '').node, n.id);
      if (n.kind === 'monitor.diff')
        for (const end of [diffPickId(n.id), diffPatchId(n.id)]) ownerOfEnd.set(end, n.id);
    }
    const pending = new Set(ownerOfEnd.values());
    const waits = (id: string) =>
      sheet.edges.some(e => {
        if (e.to.node !== id) return false;
        const end = engineEndOf(sheet, e.from);
        const owner = end ? ownerOfEnd.get(end.node) : undefined;
        return owner !== undefined && owner !== id && pending.has(owner);
      });
    while (pending.size) {
      // A loop of monitors can't be ordered: the first left is taken as it is
      const ready = [...pending].filter(id => !waits(id));
      for (const id of ready.length ? ready : [...pending].slice(0, 1)) {
        pending.delete(id);
        const n = nodeIn(sheet.nodes, id);
        if (n?.kind === 'monitor.check') projectCheck(n);
        if (n?.kind === 'monitor.diff') projectDiff(n);
      }
    }
    // The engine parser validates draft paths without input data.
    const pathCheck = (id: string, d: PinDraft) => {
      const spec = specOf('record.path.check');
      nodes[checkNodeId(id)] = {
        type: 'op',
        op: 'record.path.check',
        ...(spec ? { opVersion: spec.version } : {}),
        params: { path: d.text, language: d.language ?? 'jsonpath' },
      };
    };
    for (const t of sheet.nodes) {
      const d = drafts[t.id];
      if (!d || (t.kind !== 'monitor.tree' && t.kind !== 'op')) continue;
      pathCheck(t.id, d);
    }
    for (const [id, d] of Object.entries(drafts)) if (isCheckQuery(id)) pathCheck(id, d);
    // A wire that brings nothing, told to the engine: an op would run with the parameter typed on
    // it, or without the input, and give a value nobody asked for
    const stop = (edge: BmEdge) => {
      stopped.add(edge);
      const { to } = edge;
      const node = nodes[to.node];
      if (node && node.type !== 'input') node.noValue = [...(node.noValue ?? []), to.port].sort();
    };
    /** Whether a node gives no value because the types of what comes into it don't hold */
    const typesFail = (node: string) => flowOf(sheet, node).typing?.ok === false;
    /**
     * The typing that a list wire breaks. It's left out, and its reader says why (`typeRefusal`): the
     * engine would refuse the edit that brings it. A single value's the engine finds itself
     */
    const brokenBy = (edge: BmEdge) => {
      const { from, to } = edge;
      // What a node whose own types don't hold would give, only the sheet without its wire tells
      const flow = typesFail(from.node)
        ? { nodes: typed.nodes, edges: [...typed.edges.filter(e => e !== edge), edge] }
        : sheet;
      const ty = flowOf(flow, to.node).typing;
      if (!ty || ty.ok || !isList(outputTypeOf(flow, from))) return null;
      return ty.error !== 'types' || ty.port === to.port ? ty : null;
    };
    const refuse = (edge: BmEdge, ty: Typing & { ok: false }) => {
      const reader = nodes[edge.to.node];
      if (reader && reader.type !== 'input') reader.refused = typeRefusal(edge, ty);
    };
    /** The engine's error for types that don't hold at the end of this wire (graph.cpp, `typing`) */
    const typeRefusal = (edge: BmEdge, ty: Typing & { ok: false }): BmRefused => {
      if (ty.error === 'types')
        return {
          error: 'graphTypeMismatch',
          values: {
            from: `${edge.from.node}.${edge.from.port}`,
            fromType: ty.got ?? '',
            to: `${edge.to.node}.${edge.to.port}`,
            toType: ty.takes ?? '',
          },
        };
      return noItemsRefusal(ty.error, edge.to.node);
    };
    /** The engine's error for a node that would give a list or a record for each item */
    const noItemsRefusal = (error: NoListOf, id: string): BmRefused => {
      const node = nodeIn(sheet.nodes, id);
      if (node?.kind === 'chain') {
        const { hash } = node.definition;
        return { error, values: { node: id, op: hash, chain: hash } };
      }
      return { error, values: { node: id, op: node?.kind === 'op' ? node.op : '' } };
    };
    const reportViews: (ReportViewSettings & { id: string; from: string; type: string })[] = [];
    const treeWires = new Map<string, Map<string, BmEdge>>();
    // A chain's outputs wait each on its own ports, but where the chain repeats or runs per item, an
    // op before one port that fails for want of an input would fail them all
    const asked = { ...facts, known: new Map<string, string | null>() };
    // A wire left out stays out: put back it could change the types again, and so on
    const left = new Set(typed.edges);
    const refused = ({ to }: BmEdge): boolean => {
      const ty = flowOf(typed, to.node).typing;
      return !!ty && !ty.ok && (ty.error !== 'types' || ty.port === to.port);
    };
    // A single value where the sheet has a list, or the value of a node whose types don't hold, that
    // the sheet can't tell the type of: whether the engine lets its receiver have it
    const takesOther = ({ from, to }: BmEdge): boolean => {
      const target = nodeIn(sheet.nodes, to.node);
      if (typesFail(from.node) && target?.kind !== 'chain')
        return target?.kind !== 'op' || flowOf(typed, to.node).typing?.ok === true;
      if (itemOf(outputTypeOf(sheet, from)) !== outputTypeOf(typed, from)) return false;
      if (target?.kind === 'chain') return !isList(portOf(target, to.port)?.type ?? '');
      return target?.kind === 'op' && flowOf(typed, to.node).typing?.ok === true;
    };
    for (const e of sheet.edges) {
      if (treeSlots.has(e.to.node)) {
        const inputs = treeWires.get(e.to.node) ?? new Map<string, BmEdge>();
        inputs.set(e.to.port, e);
        treeWires.set(e.to.node, inputs);
        continue;
      }
      if (!nodes[e.to.node]) continue;
      const target = nodeIn(sheet.nodes, e.to.node);
      // Its node there is the reply's body, an input: the engine refuses the whole graph for a wire
      // to it. What a request is sent with is read by the host
      if (target && isRequestNode(target)) continue;
      const template = target?.kind === 'op' && target.op === TEMPLATE_OP ? target : null;
      const start = engineStart(e);
      const drifted = drifts(e.from);
      const leftOut = leftOutAt(sheet, e.from);
      if (
        !start ||
        !left.has(e) ||
        leftOut ||
        ((target?.kind === 'chain' || drifted || refused(e)) && wireEmpty(sheet, e, asked)) ||
        (drifted && !takesOther(e))
      ) {
        // Template's slots have their own rule for no value
        if (template) {
          stopped.add(e);
          continue;
        }
        stop(e);
        const broken = start && !wireEmpty(sheet, e, asked) ? brokenBy(e) : null;
        if (broken) refuse(e, broken);
        const reader = nodes[e.to.node];
        if (leftOut && reader.type !== 'input')
          reader.refused = noItemsRefusal(leftOut, e.from.node);
        continue;
      }
      if (target?.kind === 'monitor.report') {
        // The Report reads its slots from the page. A record's formatted text is read from the
        // corresponding formatter after the page reads the record's format.
        const from = intoEnd(e);
        if (!from) continue;
        const type = wireType(sheet, e);
        const dot = from.lastIndexOf('.');
        const viewed =
          type === 'image'
            ? {
                from: `${imageOpId('pixels', from.slice(0, dot), from.slice(dot + 1))}.out`,
                type: 'bytes',
              }
            : { from, type };
        for (const slot of reportMarkdown(target).occurrences) {
          if (reportPortId(slot.name) !== e.to.port) continue;
          const settings = readReportView(slot.options, type);
          if (settings)
            reportViews.push({
              ...settings,
              id: reportViewId(target.id, slot.name, slot.occurrence ?? 0),
              ...viewed,
            });
        }
        if (type === 'bytes') {
          const detect = specOf(DETECT_OP);
          if (detect) {
            const id = reportDetectNode(target.id, e.to.port);
            nodes[id] = { type: 'op', op: DETECT_OP, opVersion: detect.version, params: {} };
            wires.push({ from, to: id + '.in' });
          }
        }
        if (type !== 'record') continue;
        for (const format of REPORT_FORMATS) {
          const id = reportFormatNode(target.id, e.to.port, format);
          const op = `format.${format}.format`;
          const spec = specOf(op);
          nodes[id] = {
            type: 'op',
            op,
            ...(spec ? { opVersion: spec.version } : {}),
            params: format === 'json' ? { style: 'pretty', bytesItems: 'base64' } : {},
          };
          wires.push({ from, to: `${id}.in` });
        }
        continue;
      }
      const broken = brokenBy(e);
      if (broken) {
        if (template) stopped.add(e);
        else {
          stop(e);
          refuse(e, broken);
        }
        continue;
      }
      // Template: a wire goes to its slot's engine port, found from the name's place now
      const port = template ? templateEnginePort(template.params, e.to.port) : e.to.port;
      if (!port) continue;
      const from = intoEnd(e, start);
      if (!from) continue;
      wires.push({ from, to: `${e.to.node}.${port}` });
      // A slot whose bytes rule waits for its first value: a hidden Detect encoding on the
      // bytes, whose answer the page keeps as the rule (runtime.ts)
      const slot = template ? templateSlotOf(e.to.port) : null;
      if (
        template &&
        slot !== null &&
        templateRules(template.params).find(r => r.name === slot)?.bytes === 'detect'
      ) {
        const detector = specOf(DETECT_OP);
        if (
          wireType(sheet, e) === 'bytes' &&
          detector?.outputs.some(output => output.id === 'content')
        ) {
          const hint = templateDetectId(e.to.node, slot);
          nodes[hint] = { type: 'op', op: DETECT_OP, opVersion: detector.version, params: {} };
          wires.push({ from, to: hint + '.in' });
        }
      }
    }
    for (const [id, slots] of treeSlots) {
      const inputs = treeWires.get(id);
      if (!inputs) continue;
      for (const [port, slot] of slots) {
        const e = inputs.get(port);
        const from = e ? intoEnd(e, engineStart(e)) : null;
        if (!from || !e) continue;
        wires.push({ from, to: `${id}.${slot}` });
        const detector = specOf(DETECT_OP);
        if (
          wireType(sheet, e) !== 'bytes' ||
          !detector?.outputs.some(output => output.id === 'content')
        )
          continue;
        const hint = treeDetectId(id, port);
        nodes[hint] = { type: 'op', op: DETECT_OP, opVersion: detector.version, params: {} };
        wires.push({ from, to: hint + '.in' });
      }
    }
    // What a Request sends in the place of each text wired into it, and its records' JSON
    for (const n of sheet.nodes) {
      if (!isRequestNode(n)) continue;
      const wired = sheet.edges.filter(e => e.to.node === n.id);
      const isRecord = (e: BmEdge) => outputTypeOf(sheet, e.from) === 'record';
      addSentTexts(nodes, wires, n, wired, isRecord, intoEnd, specOf);
      for (const e of wired) {
        const from = startOf(e);
        if (from && isRecord(e)) recordJson(from);
      }
    }
    // A Query field completing: the prefix's query, from the Query's own record
    for (const [query, expression] of Object.entries(completes)) {
      const e = edgeTo(sheet.edges, { node: query, port: 'in' });
      // A Check row's path: its hidden Query's record
      const from = isCheckQuery(query)
        ? (wires.find(w => w.to === `${query}.in`)?.from ?? null)
        : nodes[query]
          ? startOf(e)
          : null;
      if (!from) continue;
      const spec = specOf('record.path.query');
      const id = completeNodeId(query);
      nodes[id] = {
        type: 'op',
        op: 'record.path.query',
        ...(spec ? { opVersion: spec.version } : {}),
        params: { expression },
      };
      wires.push({ from, to: `${id}.in` });
    }
    // Decode text on Detect: a hidden Detect encoding on the same input, which the strip
    // names (the same bytes, the same pick), and its candidates as JSON for the strip's hover. Not on
    // a list: Detect encoding gives a record, which the run per item refuses
    for (const n of sheet.nodes) {
      if (n.kind !== 'op' || n.op !== DECODE_OP || n.params.encoding !== 'detect') continue;
      const e = edgeTo(sheet.edges, { node: n.id, port: 'in' });
      const from = e ? intoEnd(e) : null;
      if (!e || !from || isList(outputTypeOf(sheet, e.from))) continue;
      const det = detectId(n.id);
      const detSpec = specOf(DETECT_OP);
      nodes[det] = {
        type: 'op',
        op: DETECT_OP,
        ...(detSpec ? { opVersion: detSpec.version } : {}),
        params: {},
      };
      wires.push({ from, to: `${det}.in` });
      const json = detectJsonId(n.id);
      const fmtSpec = specOf(FORMAT_JSON_OP);
      nodes[json] = {
        type: 'op',
        op: FORMAT_JSON_OP,
        ...(fmtSpec ? { opVersion: fmtSpec.version } : {}),
        params: { style: 'minified' },
      };
      wires.push({ from: `${det}.candidates`, to: `${json}.in` });
    }
    // List archive and Extract file on Detect: a hidden Archive format on the same
    // input, which the strip names ("found: tar (ustar)"), by the ops' own rule. Not on a list
    for (const n of sheet.nodes) {
      if (n.kind !== 'op' || !ARCHIVE_OPS.has(n.op) || (n.params.format ?? 'detect') !== 'detect')
        continue;
      const e = edgeTo(sheet.edges, { node: n.id, port: 'in' });
      const from = e ? intoEnd(e) : null;
      if (!e || !from || isList(outputTypeOf(sheet, e.from))) continue;
      const id = archiveDetectId(n.id);
      const spec = specOf(ARCHIVE_DETECT_OP);
      nodes[id] = {
        type: 'op',
        op: ARCHIVE_DETECT_OP,
        ...(spec ? { opVersion: spec.version } : {}),
        params: {},
      };
      wires.push({ from, to: `${id}.in` });
    }
    // A record's JSON: a hidden Format JSON (minified) on each op's record output
    // and on each record a Text view shows. The strip's preview is its start, a Text view shows it as
    // text, never the record's own bytes (its input, then its index). The engine runs it only when
    // one of them asks. XML and HTML have no single JSON form: there it refuses, and the strip and
    // the view say what the record is instead
    for (const n of sheet.nodes) {
      const ports =
        n.kind === 'op'
          ? (specOf(n.op)?.outputs ?? []).filter(p => !p.internal && p.id !== 'comments')
          : n.kind === 'chain'
            ? chainPorts(n.definition).outputs.map(p => ({ id: p.port, type: p.valueType }))
            : isRequestNode(n)
              ? portsOf(n).filter(p => p.direction === 'out')
              : [];
      for (const p of ports) {
        if (p.type !== 'record') continue;
        if (outputTypeOf(sheet, { node: n.id, port: p.id }) !== 'record') continue;
        if (drifts({ node: n.id, port: p.id })) continue;
        const from = endOf({ node: n.id, port: p.id });
        if (from) recordJson(from);
      }
    }
    // An image's picture, tiles, PNG and rows: hidden ops on each image output, which run only when
    // a view, a save or an agent asks for them
    const imageOps = (from: string) => {
      const dot = from.lastIndexOf('.');
      for (const [kind, op] of Object.entries(IMAGE_OPS)) {
        const id = imageOpId(kind as ImageOp, from.slice(0, dot), from.slice(dot + 1));
        if (nodes[id]) continue;
        const spec = specOf(op);
        nodes[id] = { type: 'op', op, ...(spec ? { opVersion: spec.version } : {}), params: {} };
        wires.push({ from, to: `${id}.in` });
      }
    };
    // A Save to file writes a list of images as PNG files: the list of them, made when it's read
    for (const n of sheet.nodes) {
      if (n.kind !== 'monitor.save') continue;
      const e = edgeTo(sheet.edges, { node: n.id, port: MONITOR_IN });
      const from = startOf(e);
      if (!e || !from || outputTypeOf(sheet, e.from) !== IMAGE_LIST) continue;
      const dot = from.lastIndexOf('.');
      const id = imageOpId('png', from.slice(0, dot), from.slice(dot + 1));
      if (nodes[id]) continue;
      const op = IMAGE_OPS.png;
      const spec = specOf(op);
      nodes[id] = { type: 'op', op, ...(spec ? { opVersion: spec.version } : {}), params: {} };
      wires.push({ from, to: `${id}.in` });
    }
    // A list: a view shows one item, from a hidden Item at on the list. Gives where the item is
    const itemFor = (view: string, from: string, index = steps[view] ?? 0): string => {
      const id = viewItemId(view);
      const spec = specOf(ITEM_AT_OP);
      nodes[id] = {
        type: 'op',
        op: ITEM_AT_OP,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { index },
      };
      wires.push({ from, to: `${id}.in` });
      return `${id}.out`;
    };
    for (const n of sheet.nodes) {
      const ports =
        n.kind === 'op'
          ? (specOf(n.op)?.outputs ?? []).filter(p => !p.internal).map(p => p.id)
          : n.kind === 'chain'
            ? chainPorts(n.definition).outputs.map(p => p.port)
            : n.kind === 'chainInput'
              ? [FILE_OUT]
              : [];
      for (const port of ports) {
        if (outputTypeOf(sheet, { node: n.id, port }) !== 'image') continue;
        if (drifts({ node: n.id, port })) continue;
        const from = endOf({ node: n.id, port });
        if (from) imageOps(from);
      }
    }
    // Every view of a list of images shows, or saves, one of them
    const itemViews = reportViews.filter(view => view.type === IMAGE_LIST);
    for (const n of sheet.nodes) {
      if (!ITEM_VIEWS.has(n.kind)) continue;
      const e = edgeTo(sheet.edges, { node: n.id, port: MONITOR_IN });
      const from = startOf(e);
      if (e && from && outputTypeOf(sheet, e.from) === IMAGE_LIST) imageOps(itemFor(n.id, from));
    }
    for (const view of itemViews) imageOps(itemFor(view.id, view.from));
    // Both monitors can read the JSON of a record pin. Text also indexes the value it shows.
    const textInputs: {
      id: string;
      from: string;
      type: string;
      encoding: string;
      forExport?: boolean;
    }[] = reportViews
      .filter(view => view.view === 'text')
      .flatMap(view => [
        view,
        { ...view, id: reportTextViewId(view.id, 'sidebar') },
        // The export reads a list's first item: its own detection, for every item the view
        // detects (a text is UTF-8, a number or a bool is shown as a value)
        ...(itemOf(view.type) &&
        !['text', 'number', 'bool'].includes(itemOf(view.type) as string) &&
        view.encoding === TEXT_AUTO
          ? [{ ...view, id: reportTextViewId(view.id, 'export'), forExport: true }]
          : []),
      ]);
    for (const n of sheet.nodes) {
      if (n.kind !== 'monitor.text' && n.kind !== 'monitor.tree') continue;
      const e = edgeTo(sheet.edges, { node: n.id, port: MONITOR_IN });
      const fromNode = e && nodeIn(sheet.nodes, e.from.node);
      const from = startOf(e);
      if (!e || !fromNode || !from) continue;
      const type = outputTypeOf(sheet, e.from);
      if (n.kind === 'monitor.text') textInputs.push({ ...n, from, type });
      else if (type === 'record') recordJson(from);
    }
    for (const n of textInputs) {
      const { from } = n;
      let { type } = n;
      if (type === 'image' || type === IMAGE_LIST) continue;
      let indexed = from;
      // A record isn't text: the view shows its JSON, and indexes that
      if (type === 'record') {
        indexed = `${recordJson(from)}.out`;
        type = 'text';
      }
      const item = itemOf(type);
      if (item) {
        indexed = itemFor(n.id, from, n.forExport ? 0 : undefined);
        type = item;
      }
      // Scalar values occupy one line and do not feed a byte-based line index.
      if (type === 'number' || type === 'bool') continue;
      const text = type === 'text';
      // Auto: a hidden Detect encoding on the bytes shown (a list's item), whose Encoding
      // and Found the view reads (never its Candidates, a record that shares the whole input). Never
      // on a text (UTF-8 already) or a record's JSON
      let encoding = n.encoding;
      if (n.encoding === TEXT_AUTO && !text) {
        const det = textDetectId(n.id);
        const detSpec = specOf(DETECT_OP);
        nodes[det] = {
          type: 'op',
          op: DETECT_OP,
          ...(detSpec ? { opVersion: detSpec.version } : {}),
          params: {},
        };
        wires.push({ from: indexed, to: `${det}.in` });
        // The lines are counted once the encoding is known: in its units, and after the detector,
        // which a 1 GiB count would otherwise hold up on the web's one thread
        if (detected[n.id] === undefined) continue;
        encoding = detected[n.id];
      }
      const op = text ? 'text.lines.index' : 'bytes.lines.index';
      const spec = specOf(op);
      const id = lineIndexId(n.id);
      nodes[id] = {
        type: 'op',
        op,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { unit: lineUnit(text ? 'utf-8' : encoding) },
      };
      wires.push({ from: indexed, to: `${id}.in` });
    }
    // The Entropy view: its mode's op, hidden, on the value wired into it
    const entropyInputs = reportViews.filter(view => view.view === 'entropy');
    for (const n of sheet.nodes) {
      if (n.kind !== 'monitor.entropy') continue;
      const e = edgeTo(sheet.edges, { node: n.id, port: MONITOR_IN });
      const from = e ? intoEnd(e) : null;
      if (!e || !from) continue;
      entropyInputs.push({
        ...n,
        from,
        view: 'entropy',
        type: outputTypeOf(sheet, e.from),
        encoding: TEXT_AUTO,
        zoom: 'fit',
      });
    }
    for (const n of entropyInputs) {
      // Counts are drawn as they are
      if (n.type === COUNTS_TYPE) continue;
      let { from } = n;
      // An image is measured by its pixels, of a list by the one item's
      if (n.type === IMAGE_LIST) from = `${imageOpId('pixels', viewItemId(n.id), 'out')}.out`;
      else if (itemOf(n.type)) from = itemFor(n.id, from);
      const entropy = n.mode === 'entropy';
      const op = entropy ? ENTROPY_OP : FREQUENCY_OP;
      const spec = specOf(op);
      const id = entropy ? entropyId(n.id) : frequencyId(n.id);
      nodes[id] = {
        type: 'op',
        op,
        ...(spec ? { opVersion: spec.version } : {}),
        params: entropy ? { blockSize: n.blockSize } : {},
      };
      wires.push({ from, to: `${id}.in` });
    }
    if (outputs) {
      const ordered = sheet.nodes
        .filter(n => n.kind === 'chainOutput')
        .sort((a, b) => a.raw.order - b.raw.order);
      for (const n of ordered) {
        const edge = edgeTo(sheet.edges, { node: n.id, port: 'in' });
        // What a node of a newer version gives has another type here than the output's own
        const fits = !!edge && isList(outputTypeOf(typed, edge.from)) === isList(n.raw.valueType);
        const from = edge && fits ? intoEnd(edge) : null;
        outputs.push({
          port: n.raw.port,
          ...(from ? { from } : {}),
          valueType: n.raw.valueType,
        });
      }
    }
    // A refused node reads nothing, and the engine would refuse an edit that brings it another list
    const read = wires.filter(({ to }) => {
      const reader = nodes[to.slice(0, to.lastIndexOf('.'))];
      return !(reader && reader.type !== 'input' && reader.refused);
    });
    read.sort((a, b) => (a.to < b.to ? -1 : a.to > b.to ? 1 : 0));
    const chains = usedDefinitions(nodes, sheet.chains?.graph);
    return {
      graph: { nodes, wires: read, ...(Object.keys(chains).length ? { chains } : {}) },
      stopped,
    };
  }

  /**
   * Where the value on a sheet's output port is in the engine: the node's own port, or for a Tree
   * monitor's pin, its hidden op's. A Reroute's output isn't in the engine at all: the value is
   * whatever feeds the reroute, walked back through any number of them. A reroute with
   * nothing on its input, or a newer BinEye's converter on its wire, names no engine end: what it
   * feeds waits, as for an unplugged input.
   */
  function engineEndOf(
    sheet: BmSheet,
    from: { node: string; port: string }
  ): { node: string; port: string } | null {
    let cur = from;
    for (let hops = 0; hops < 64; hops++) {
      const n = nodeIn(sheet.nodes, cur.node);
      if (n?.kind !== 'reroute') break;
      const e = edgeTo(sheet.edges, { node: cur.node, port: 'in' });
      if (!e || e.converter?.raw) return null;
      cur = e.from;
    }
    // A bypassed node's other outputs give no value
    const pair = passingPair(nodeIn(sheet.nodes, cur.node));
    if (pair && cur.port !== pair.to) return null;
    const node = nodeIn(sheet.nodes, cur.node);
    if (node?.kind === 'monitor.tree') return { node: pinNodeId(node.id, cur.port), port: 'out' };
    // The Check monitor's outputs are its summary's
    if (node?.kind === 'monitor.check') return checkOutputEnd(node.id, cur.port);
    // The Diff monitor's outputs are its pick's (the diff that ran), and its patch's
    if (node?.kind === 'monitor.diff') return diffOutputEnd(node.id, cur.port);
    if (isRequestNode(node)) return replyEnd(node.id, cur.port);
    if (node?.kind === 'variables')
      return { node: variableTextId(node.id, cur.port), port: FILE_OUT };
    if (node?.kind === 'monitor.report' && cur.port === REPORT_HTML)
      return { node: node.id, port: 'out' };
    return cur;
  }

  /**
   * Where a wire's value comes from in the engine: its converter when one runs on it
   * (`<to>~conv~<port>`), else its start through its reroutes; nowhere behind a newer BinEye's
   * converter, which this build doesn't run
   */
  function wireSource(sheet: BmSheet, edge: BmEdge): { node: string; port: string } | null {
    if (edge.converter?.raw) return null;
    const conv = converterOf(sheet, edge);
    if (conv && !passesThrough(conv))
      return { node: converterId(edge.to), port: converterOutput(conv.op) };
    return engineEndOf(sheet, edge.from);
  }

  /** The type of the value a wire gives its port: what it carries, converted when one runs on it */
  function wireType(sheet: BmSheet, edge: BmEdge): string {
    return typeGiven(outputTypeOf(sheet, edge.from), converterOf(sheet, edge));
  }

  return { projectGraph, engineEndOf, wireSource, wireType };
}

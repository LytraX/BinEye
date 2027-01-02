/**
 * Which inputs of a chain made from a sheet's nodes can take one item where they were fed a list
 * (collapse.ts). A chain whose input takes one value runs once an item by itself, so it then takes a
 * list and a single value alike. The results must be the ones the nodes gave, so an input takes one
 * item only when all of this holds; when it can't be told, it stays a list:
 *
 * - every node the list reaches runs per item on it: none takes it whole (Sort, Join, a view), has a
 *   Repeat (its passes end by the whole list) or leaves out the items that don't fit;
 * - every output comes from every list and every other input: run per item, the chain is one node,
 *   which fails whole when an input fails, two lists have different lengths or an item fails;
 * - for the same reason, with more than one output, a node that may fail is on the way to each;
 * - nothing that may fail is worked out apart from the lists: on an empty list the chain runs
 *   nothing, so that failure wouldn't show.
 */
import { listOf, itemOf } from '../list-types';
import { mayFail, specOf } from '../ops';
import { portTakes } from '../op-spec';
import { bypassRules } from '../projection/bypass';
import { chainPorts } from '../projection/chain-interface';
import { passesThrough } from '../projection/converters';
import type { BmEdge, BmUiNode } from '../projection/sheet';
import type { ChainDoc } from '../../../format/bitsmixer/schema';
import { walkDeep, type DeepWalk } from '../../../utils/deep-walk';
import { converterOf, flowOf, outputTypeOf, portsOf, typeKnown } from './wires';

interface Inner {
  nodes: BmUiNode[];
  edges: BmEdge[];
}
type Ids = ReadonlySet<string>;
type Input = Extract<BmUiNode, { kind: 'chainInput' }>;

const { passingPair } = bypassRules(specOf);
const NONE: Ids = new Set();

/** The nodes that compute with what they get */
const runs = (n: BmUiNode) => n.kind === 'op' || n.kind === 'chain';
/** The values a sheet holds itself: they never fail */
const HOLDS = new Set<BmUiNode['kind']>([
  'input',
  'input.number',
  'input.list',
  'secret',
  'variables',
  'request.http',
  'chainInput',
]);

/**
 * Whether a chain inside, run per item, fails exactly when its only output does. Its inputs and its
 * nodes that no output reads count only where it's a node of its own, not where it runs once
 */
function failsAsOne(definition: ChainDoc): boolean {
  const { nodes, edges, convertedEdges = [] } = definition.sheet;
  const outputs = nodes.filter(n => n.type === 'chainOutput');
  if (outputs.length !== 1) return false;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const reached = new Set([outputs[0].id]);
  for (const id of reached)
    for (const e of [...edges, ...convertedEdges]) if (e.to.node === id) reached.add(e.from.node);
  for (const id of reached) {
    const type = byId.get(id)?.type;
    if (type !== 'op' && type !== 'chainInput' && type !== 'chainOutput' && type !== 'input')
      return false;
    if ((byId.get(id) as { bypass?: boolean }).bypass) return false;
  }
  return (
    nodes.every(n => n.type !== 'chainInput' || reached.has(n.id)) &&
    definition.params.every(p => p.targets.every(t => reached.has(t.node)))
  );
}

/** Whether a node, given a list, gives for each item what it gives for that item alone */
function runsAsItems(node: BmUiNode, wired: Ids): boolean {
  if (node.kind === 'chain')
    return !node.raw.repeat && failsAsOne(node.definition) && allWired(node, wired);
  if (node.kind !== 'op' || node.repeat) return false;
  const spec = specOf(node.op);
  if (!spec || spec.purity === 'effect') return false;
  const skip = spec.skipItems;
  if (skip) {
    const value = node.params[skip.param] ?? spec.params.find(p => p.id === skip.param)?.default;
    if (wired.has(skip.param) || value === skip.equals) return false;
  }
  return !spec.inputs.some(p => p.absentWhenFailed) && allWired(node, wired);
}

/** Whether every input that needs a value has one */
function allWired(node: BmUiNode, wired: Ids): boolean {
  if (node.kind === 'chain')
    return chainPorts(node.definition).inputs.every(p => p.default || wired.has(p.port));
  if (node.kind !== 'op') return false;
  const pair = passingPair(node);
  if (pair) return wired.has(pair.from);
  return !!specOf(node.op)?.inputs.every(p => p.optional || wired.has(p.id));
}

/** The inputs whose list every node takes an item at a time, and what each node's values come from */
function listsPerItem(inner: Inner): { lists: Ids; from: (node: string) => Ids } | null {
  const byId = new Map(inner.nodes.map(n => [n.id, n]));
  const lists = new Set(
    inner.nodes.flatMap(n =>
      n.kind === 'chainInput' && itemOf(n.raw.valueType) !== null ? [n.id] : []
    )
  );
  /** One look at every node: true when it holds, null when it can't be told, else the lists taken whole */
  const look = (memo: Map<string, Ids>): Ids | true | null => {
    let whole: Ids | null = null;
    let unclear = false;
    function* from(id: string): DeepWalk<string, Ids> {
      memo.set(id, NONE);
      const node = byId.get(id);
      const comes = node ? yield* of(node) : NONE;
      memo.set(id, comes);
      return comes;
    }
    function* of(node: BmUiNode): DeepWalk<string, Ids> {
      if (node.kind === 'chainInput') return lists.has(node.id) ? new Set([node.id]) : NONE;
      const into = inner.edges.filter(e => e.to.node === node.id);
      const given = new Map<BmEdge, Ids>();
      for (const e of into) {
        const lists = yield e.from.node;
        if (lists.size) given.set(e, lists);
      }
      const listed = [...given.keys()];
      if (!listed.length) return NONE;
      const all = new Set([...given.values()].flatMap(lists => [...lists]));
      if (node.kind === 'reroute' || node.kind === 'chainOutput') return all;
      const typing = flowOf(inner, node.id).typing;
      const each = typing?.ok ? typing.liftedPorts : [];
      const taken = listed.filter(e => !each.includes(e.to.port));
      if (!runs(node) || taken.length) {
        whole ??= new Set((runs(node) ? taken : listed).flatMap(e => [...(given.get(e) ?? NONE)]));
        return NONE;
      }
      const pair = passingPair(node);
      if (
        !runsAsItems(node, new Set(into.map(e => e.to.port))) ||
        // A list of the chain's own beside it would be taken whole for each item
        listed.length !== each.length ||
        // Bypassed: only the input it passes on counts, and only that output has a value
        (isBypassed(node) && !(pair && listed.every(e => e.to.port === pair.from))) ||
        (pair && inner.edges.some(e => e.from.node === node.id && e.from.port !== pair.to))
      )
        unclear = true;
      return all;
    }
    for (const n of inner.nodes)
      if (!memo.has(n.id)) walkDeep(from(n.id), from, id => memo.get(id));
    return whole ?? (unclear ? null : true);
  };
  while (lists.size) {
    const memo = new Map<string, Ids>();
    const found = look(memo);
    if (found === null) return null;
    if (found === true) return { lists, from: id => memo.get(id) ?? NONE };
    for (const id of found) lists.delete(id);
  }
  return null;
}

const isBypassed = (n: BmUiNode) =>
  n.kind === 'op' ? n.bypass === true : n.kind === 'chain' && n.raw.bypass === true;

/** Whether the chain, run per item, fails exactly when the nodes failed */
function failsAlike(inner: Inner, lists: Ids, from: (node: string) => Ids): boolean {
  const byId = new Map(inner.nodes.map(n => [n.id, n]));
  const readBy = (id: string) => {
    const node = byId.get(id);
    const pair = node && passingPair(node);
    return inner.edges.filter(e => e.to.node === id && (!pair || e.to.port === pair.from));
  };
  const outputs = inner.nodes.filter(n => n.kind === 'chainOutput');
  // Without an output, what the nodes at the ends give stands for one
  const ends = outputs.length
    ? outputs
    : inner.nodes.filter(n => runs(n) && !inner.edges.some(e => e.from.node === n.id));
  const reaches = ends.map(end => {
    const reached = new Set([end.id]);
    for (const id of reached) for (const e of readBy(id)) reached.add(e.from.node);
    return reached;
  });
  if (!ends.every(end => from(end.id).size === lists.size)) return false;
  const inputs = inner.nodes.filter(n => n.kind === 'chainInput');
  if (!inputs.every(n => reaches.every(r => r.has(n.id)))) return false;
  const fails = (id: string) => {
    const node = byId.get(id) as BmUiNode;
    if (HOLDS.has(node.kind) || node.kind === 'reroute' || node.kind === 'chainOutput')
      return false;
    if (node.kind !== 'op') return true;
    const spec = specOf(node.op);
    const wired = readBy(id).map(e => e.to.port);
    return !spec || mayFail(spec) || spec.params.some(p => wired.includes(p.id));
  };
  const converts = (e: BmEdge) => {
    const converter = converterOf(inner, e);
    return !!converter && !passesThrough(converter);
  };
  for (const id of new Set(reaches.flatMap(r => [...r]))) {
    const apart = !from(id).size;
    const wires = readBy(id);
    if (apart && fails(id)) return false;
    // A conversion of a value that comes from no list is worked out apart from them
    if (wires.some(e => !from(e.from.node).size && converts(e))) return false;
    if ((fails(id) || wires.some(converts)) && !reaches.every(r => r.has(id))) return false;
  }
  return true;
}

/** The type the ports an input feeds all take its items as; else the items' own */
function takenAs(inner: Inner, input: Input): string {
  const item = itemOf(input.raw.valueType) as string;
  const types = new Set<string>();
  const ends = [input.id];
  for (const id of ends)
    for (const e of inner.edges) {
      if (e.from.node !== id) continue;
      const node = inner.nodes.find(n => n.id === e.to.node);
      if (node?.kind === 'reroute') {
        ends.push(node.id);
        continue;
      }
      const port = node && portsOf(node).find(p => p.id === e.to.port && p.direction === 'in');
      const converter = converterOf(inner, e);
      // What a converter takes is what it's fed
      const own = !port || port.accepts?.includes(item) || !portTakes(port.type, item);
      types.add(own || (converter && !passesThrough(converter)) ? item : port.type);
    }
  return types.size === 1 ? [...types][0] : item;
}

/** The sheet with these types on its Chain inputs and outputs */
function typed(inner: Inner, types: ReadonlyMap<string, string>): Inner {
  return {
    edges: [...inner.edges],
    nodes: inner.nodes.map(n => {
      const valueType = types.get(n.id);
      return valueType === undefined || (n.kind !== 'chainInput' && n.kind !== 'chainOutput')
        ? n
        : ({ ...n, raw: { ...n.raw, valueType } } as BmUiNode);
    }),
  };
}

/** Whether each node gives with `types` one item of what it gave, and the rest what it did */
function givesItems(
  inner: Inner,
  types: ReadonlyMap<string, string>,
  from: (node: string) => Ids
): boolean {
  const after = typed(inner, types);
  return inner.nodes.every(n => {
    if (!runs(n)) return true;
    if (flowOf(after, n.id).typing?.ok === false) return false;
    const listed = from(n.id).size > 0;
    const pair = passingPair(n);
    return portsOf(n)
      .filter(p => p.direction === 'out' && (!pair || p.id === pair.to))
      .every(p => {
        const before = outputTypeOf(inner, { node: n.id, port: p.id });
        const now = outputTypeOf(after, { node: n.id, port: p.id });
        return before === (listed ? listOf(now) : now);
      });
  });
}

/**
 * The types of a new chain's inputs and outputs that take and give one item, by their nodes' ids:
 * `inner` is its sheet, with each port typed as its wire. Empty when every list stays one
 */
export function itemPorts(inner: Inner): ReadonlyMap<string, string> {
  const none = new Map<string, string>();
  const known = inner.edges.every(e => !e.converter?.raw && typeKnown(inner, e.from));
  if (!known || inner.nodes.some(n => n.kind === 'opaque')) return none;
  const found = listsPerItem(inner);
  if (!found || !failsAlike(inner, found.lists, found.from)) return none;
  const outputs = inner.nodes.flatMap(n =>
    n.kind === 'chainOutput' ? [[n.id, itemOf(n.raw.valueType) ?? n.raw.valueType] as const] : []
  );
  const inputs = inner.nodes.filter(
    (n): n is Input => n.kind === 'chainInput' && found.lists.has(n.id)
  );
  // As the ports take them; when an output would then have another type, as the items are
  for (const typeOf of [
    (n: Input) => takenAs(inner, n),
    (n: Input) => itemOf(n.raw.valueType) as string,
  ]) {
    const types = new Map([...inputs.map(n => [n.id, typeOf(n)] as const), ...outputs]);
    if (givesItems(inner, types, found.from)) return types;
  }
  return none;
}

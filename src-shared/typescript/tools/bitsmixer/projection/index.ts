import { numberInputHex } from './number-input';
import { numberConstantText } from '../../../format/bitsmixer/chain-constants';
import type { ChainDoc, ChainInputNodeDoc, SheetDoc } from '../../../format/bitsmixer/schema';
import type { ChainRead } from '../../../format/bitsmixer/chains';
import type { BmChain, BmInputValue, BmParam } from '../client/types';
import type { BmSheet, SheetChains } from './sheet';
import { itemOf } from '../list-types';
import { documentSheetReader } from './document-sheet';
import { graphProjection } from './graph';
import { listDefaultId, type CopyProbe } from './hidden-ids';
import { addListProducer, LIST_LINES_OP } from './list-producer';
import { bytesToHex } from '../../../utils/hex';
import { encodingAwaited, inlineBytes, unreadText } from './inline-data';
import type { OpLookup } from './ports';
import type { PatchNames } from './diff';
import { definitionOfProjection, keepDefinition } from './projected-definitions';

export { definitionOfProjection } from './projected-definitions';

/**
 * Whether a chain's graph, or one inside it, is without a text whose tables aren't here: it's
 * another one once they are, so nobody keeps it till then
 */
export function awaitsText(chain: BmChain): boolean {
  const made = definitionOfProjection(chain);
  if (!made) return false;
  const { definition, sheet } = made;
  return (
    definition.sources.some(source => encodingAwaited(source) !== null) ||
    Object.values(sheet.chains?.graph ?? {}).some(awaitsText)
  );
}

/** The definitions found inside others, by the read they were resolved with */
const nestedProjections = new WeakMap<ChainRead, Map<string, BmChain>>();

/** The graphs of the chains a definition's sheet holds, and of those inside them */
function nestedChains(nodes: BmSheet['nodes'], chains: ChainRead, specOf: OpLookup): SheetChains {
  let known = nestedProjections.get(chains);
  if (!known) nestedProjections.set(chains, (known = new Map()));
  const nested: SheetChains = { graph: {}, names: {} };
  for (const node of nodes) {
    if (node.kind !== 'chain' || node.definition.hash in nested.graph) continue;
    const { definition } = node;
    let graph = known.get(definition.hash);
    if (!graph) {
      graph = projectDefinition(definition, chains, specOf);
      if (!awaitsText(graph)) known.set(definition.hash, graph);
    }
    const inside = definitionOfProjection(graph)?.sheet.chains;
    Object.assign(nested.graph, inside?.graph, { [definition.hash]: graph });
    Object.assign(nested.names, inside?.names, { [definition.hash]: definition.card.name });
  }
  return nested;
}

/** The form for a scalar default. List defaults are projected as a producer in the body. */
export function inputDefault(node: ChainInputNodeDoc): BmInputValue | undefined {
  const data = node.default;
  if (!data) return undefined;
  switch (node.valueType) {
    case 'bool':
      return { hex: data.value === true ? '01' : '00', valueType: 'bool' };
    case 'number': {
      const text = numberConstantText(String(data.value), data.form);
      return data.numberReading
        ? { hex: numberInputHex({ text, ...data.numberReading }), valueType: 'number' }
        : { text, valueType: 'number' };
    }
    case 'text':
      return { text: String(data.value), valueType: 'text' };
    case 'bytes':
      return data.form === 'hex'
        ? { hex: String(data.value), valueType: 'bytes' }
        : { text: String(data.value), valueType: 'bytes' };
    default:
      return undefined;
  }
}

/** Carry an inferred list's reader choices into either projection of the constant. */
export function listReadingParams(
  data: NonNullable<ChainInputNodeDoc['default']>
): Record<string, BmParam> {
  const reading = data.listReading;
  return reading
    ? {
        mark: reading.mark ?? 'dot',
        group: reading.group ?? 'none',
        as: reading.as ?? 'automatic',
      }
    : {};
}

/**
 * Where an unwired Chain input's value comes from inside its definition, as the engine reads it:
 * its list default's producer, else the boundary itself holding its scalar default, else nowhere
 * (what it feeds gets no value)
 */
export function chainInputDefaultEnd(
  node: ChainInputNodeDoc,
  id: string
): { node: string; port: string } | null {
  if (itemOf(node.valueType) && node.default) return { node: listDefaultId(id), port: 'out' };
  return inputDefault(node) ? { node: id, port: 'out' } : null;
}

/**
 * Projects a validated definition into the session's graph form. Resolve nested versions with
 * the document's ChainRead and supply the op catalogue used by the engine under test.
 * The result is a single definition keyed by its hash by the caller. It contains no other
 * definitions. Load any referenced versions alongside it in the graph's chains map. `view` gives
 * the hidden ops of a Text view or a copy inside it what a sheet's would have.
 */
export function projectDefinition(
  definition: ChainDoc,
  chains: ChainRead,
  specOf: OpLookup,
  /**
   * The definition's view, by its node ids: a Text view's list item and encoding, a Tree monitor's
   * copy probe and its row menu's queries, the names in a Diff's copied patch
   */
  view: {
    steps?: Record<string, number>;
    detected?: Record<string, string>;
    probes?: Record<string, CopyProbe>;
    queries?: Record<string, readonly string[]>;
    patches?: Record<string, PatchNames>;
  } = {}
): BmChain {
  const readSheet = documentSheetReader(specOf);
  const { projectGraph } = graphProjection(specOf);
  const read = readSheet(
    {
      ...definition.sheet,
      id: definition.id,
      displayName: definition.card.name,
      zoom: definition.view.zoom,
      pan: definition.view.pan,
    } as SheetDoc,
    chains,
    true
  );
  const sheet: BmSheet = { ...read, chains: nestedChains(read.nodes, chains, specOf) };
  const inline = new Map(definition.sources.map(source => [source.id, source]));
  const outputs: BmChain['outputs'] = [];
  const graph = projectGraph(
    sheet,
    id => {
      const source = id ? inline.get(id) : undefined;
      if (!source) return null;
      const bytes = inlineBytes(source);
      return bytes ? { hex: bytesToHex(bytes) } : unreadText(source);
    },
    { outputs, ...view }
  );
  const nodes: BmChain['nodes'] = { ...graph.nodes };
  const wires = graph.wires ?? [];
  for (const node of sheet.nodes) {
    if (node.kind !== 'chainInput') continue;
    const { raw, id } = node;
    const value = inputDefault(raw);
    const boundary: Extract<BmChain['nodes'][string], { type: 'chainInput' }> = {
      type: 'chainInput',
      port: raw.port,
      valueType: raw.valueType,
      ...(value ? { default: value } : {}),
    };
    const item = itemOf(raw.valueType);
    const end = chainInputDefaultEnd(raw, id);
    if (item && raw.default && end && end.node !== id) {
      boundary.defaultFrom = addListProducer(nodes, wires, {
        owner: id,
        producer: end.node,
        value: { text: String(raw.default.value), valueType: 'text' },
        params: { itemType: item, ...listReadingParams(raw.default) },
        version: specOf(LIST_LINES_OP)?.version,
      });
    }
    nodes[id] = boundary;
  }
  // A shown parameter of a node this build can't use still names a node of the graph: the engine
  // refuses a target that isn't there, and the whole chain with it. An op id no engine has gives
  // an opaque node there too
  const opaque = new Set(sheet.nodes.flatMap(n => (n.kind === 'opaque' ? [n.id] : [])));
  for (const { targets } of definition.params)
    for (const { node } of targets)
      if (opaque.has(node)) nodes[node] = { type: 'op', op: 'opaque', params: {} };
  const chain: BmChain = {
    id: definition.id,
    nodes,
    wires,
    outputs,
    params: definition.params.map(p => ({
      id: p.id,
      targets: p.targets.map(t => `${t.node}.${t.param}`),
    })),
    ...(definition.pair ? { pair: definition.pair } : {}),
  };
  keepDefinition(chain, { definition, sheet });
  return chain;
}

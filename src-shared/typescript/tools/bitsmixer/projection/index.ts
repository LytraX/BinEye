import { numberConstantText } from '../../../format/bitsmixer/chain-constants';
import type { ChainDoc, ChainInputNodeDoc, SheetDoc } from '../../../format/bitsmixer/schema';
import type { ChainRead } from '../../../format/bitsmixer/chains';
import type { BmChain, BmInputValue } from '../client/types';
import { itemOf } from '../list-types';
import { documentSheetReader } from './document-sheet';
import { graphProjection } from './graph';
import { listDefaultId, type CopyProbe } from './hidden-ids';
import { addListProducer, LIST_LINES_OP } from './list-producer';
import { bytesToHex, inlineBytes } from './inline-data';
import type { OpLookup } from './ports';

/** The form for a scalar default. List defaults are projected as a producer in the body. */
export function inputDefault(node: ChainInputNodeDoc): BmInputValue | undefined {
  const data = node.default;
  if (!data) return undefined;
  switch (node.valueType) {
    case 'bool':
      return { hex: data.value === true ? '01' : '00', valueType: 'bool' };
    case 'number':
      return { text: numberConstantText(String(data.value), data.form), valueType: 'number' };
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
   * copy probe
   */
  view: {
    steps?: Record<string, number>;
    detected?: Record<string, string>;
    probes?: Record<string, CopyProbe>;
  } = {}
): BmChain {
  const readSheet = documentSheetReader(specOf);
  const { projectGraph } = graphProjection(specOf);
  const sheet = readSheet(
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
  const inline = new Map(definition.sources.map(source => [source.id, inlineBytes(source)]));
  const outputs: BmChain['outputs'] = [];
  const graph = projectGraph(
    sheet,
    id => {
      const bytes = id ? inline.get(id) : null;
      return bytes ? { hex: bytesToHex(bytes) } : null;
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
    if (item && raw.default) {
      boundary.defaultFrom = addListProducer(nodes, wires, {
        owner: id,
        producer: listDefaultId(id),
        value: { text: String(raw.default.value), valueType: 'text' },
        params: { itemType: item },
        version: specOf(LIST_LINES_OP)?.version,
      });
    }
    nodes[id] = boundary;
  }
  return {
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
}

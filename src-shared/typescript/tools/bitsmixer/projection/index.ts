import { numberConstantText } from '../../../format/bitsmixer/chain-constants';
import type { ChainDoc, ChainInputNodeDoc, SheetDoc } from '../../../format/bitsmixer/schema';
import type { ChainRead } from '../../../format/bitsmixer/chains';
import type { BmChain, BmInputValue } from '../client/types';
import { itemOf } from '../list-types';
import { documentSheetReader } from './document-sheet';
import { graphProjection, LIST_LINES_OP, listTextId } from './graph';
import { bytesToHex, inlineBytes } from './inline-data';
import type { OpLookup } from './ports';
export type { OpLookup } from './ports';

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
 * definitions. Load any referenced versions alongside it in the graph's chains map.
 */
export function projectDefinition(
  definition: ChainDoc,
  chains: ChainRead,
  specOf: OpLookup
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
    { outputs }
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
      const textId = listTextId(id);
      const listId = `${id}~lines`;
      const spec = specOf(LIST_LINES_OP);
      nodes[textId] = {
        type: 'input',
        value: { text: String(raw.default.value), valueType: 'text' },
      };
      nodes[listId] = {
        type: 'op',
        op: LIST_LINES_OP,
        ...(spec ? { opVersion: spec.version } : {}),
        params: { itemType: item },
      };
      wires.push({ from: `${textId}.out`, to: `${listId}.in` });
      boundary.defaultFrom = `${listId}.out`;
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

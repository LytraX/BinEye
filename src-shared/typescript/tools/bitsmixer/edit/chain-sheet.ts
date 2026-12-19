/**
 * A chain's definition as the sheet the canvas edits, and back (bitsmixer-chains.md 1.3): the
 * same nodes and wires as a sheet's, with its Chain input and Chain output nodes. Pure.
 *
 * The definition's own sources are renamed into the source store's ids while it's open
 * (`sourceIds`: the store's id for each of its own), since a sheet's sources and a definition's
 * may share ids; the body written back names its own ids again.
 */
import type {
  ChainDoc,
  ChainInputNodeDoc,
  ChainOutputNodeDoc,
  InlineDataDoc,
  SheetDoc,
  SourceDoc,
} from '@shared/format/bitsmixer/schema';
import { chainSourcesNamed, type ChainRead } from '@shared/format/bitsmixer/chains';
import { withLastPorts } from '@shared/tools/bitsmixer/chain-edit';
import type { BmEdge, BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { mapNodeSources, nodeSources } from '@shared/tools/bitsmixer/projection/node-sources';
import { sheetFromDoc, sheetToDoc } from '@shared/tools/bitsmixer/edit/manifest-glue';
import type { LoadedSheet, Viewport } from '@shared/tools/bitsmixer/edit/manifest-glue';

/** The definition's sheet as the canvas's, its sources under the store's ids */
export function definitionSheet(
  definition: ChainDoc,
  read: ChainRead,
  sourceIds: ReadonlyMap<string, string> = new Map()
): LoadedSheet {
  const doc = {
    ...definition.sheet,
    id: definition.id,
    displayName: definition.card.name,
    zoom: definition.view.zoom,
    pan: definition.view.pan,
  } as SheetDoc;
  const sheet = sheetFromDoc(doc, read, true);
  const nodes = sheet.nodes.map(n => mapNodeSources(n, id => sourceIds.get(id) ?? id));
  return {
    nodes,
    edges: sheet.edges,
    viewport: sheet.viewport,
    hideSpeedNotes: false,
  };
}

const SHEET_FIELDS = ['id', 'displayName', 'zoom', 'pan', 'hideSpeedNotes'];

/**
 * The definition as the sheet now has it: its nodes and wires, its interface from its Chain input
 * and output nodes, the promoted parameters whose targets are still there, its sources (by its own
 * ids) and its viewport. `hash` and `history` are the version's; the edit step sets them
 */
export function definitionBody(
  definition: ChainDoc,
  sheet: { nodes: BmUiNode[]; edges: BmEdge[]; viewport: Viewport },
  sources: readonly SourceDoc[],
  localIds: ReadonlyMap<string, string> = new Map()
): ChainDoc {
  const local = (id: string) => localIds.get(id) ?? id;
  const nodes = sheet.nodes.map(n => mapNodeSources(n, local));
  const doc = sheetToDoc(
    {
      id: definition.id,
      displayName: definition.card.name,
      nodes,
      edges: sheet.edges,
      viewport: sheet.viewport,
      hideSpeedNotes: false,
    },
    {
      ...definition.sheet,
      id: definition.id,
      displayName: definition.card.name,
      zoom: definition.view.zoom,
      pan: definition.view.pan,
    } as SheetDoc
  ) as unknown as Record<string, unknown>;
  for (const key of SHEET_FIELDS) delete doc[key];
  const docNodes = doc.nodes as ChainDoc['sheet']['nodes'];
  const ports = <T extends ChainInputNodeDoc | ChainOutputNodeDoc>(type: T['type']) =>
    docNodes
      .filter((n): n is T => n.type === type)
      .sort((a, b) => a.order - b.order)
      .map(n => ({ port: n.port, node: n.id }));
  const inputs = ports<ChainInputNodeDoc>('chainInput');
  const outputs = ports<ChainOutputNodeDoc>('chainOutput');
  const ids = new Set(docNodes.map(n => n.id));
  const params = definition.params.flatMap(p => {
    const targets = p.targets.filter(t => ids.has(t.node));
    return targets.length ? [{ ...p, targets }] : [];
  });
  const kinds = new Map(
    docNodes.flatMap(n =>
      n.type === 'chainInput' || n.type === 'chainOutput'
        ? [[(n as ChainInputNodeDoc).port, (n as ChainInputNodeDoc).valueType]]
        : []
    )
  );
  const pair =
    definition.pair &&
    kinds.has(definition.pair.from) &&
    kinds.get(definition.pair.from) === kinds.get(definition.pair.to)
      ? definition.pair
      : null;
  const named = new Set(nodes.flatMap(nodeSources));
  // A source that no node named in what this build can read: a newer BinEye's node may, so it stays
  // while one is here
  if (nodes.some(n => n.kind === 'opaque')) {
    const read = new Set(chainSourcesNamed(definition.sheet.nodes).map(ref => ref.source));
    for (const { id } of definition.sources) if (!read.has(id)) named.add(id);
  }
  const own = sources
    .filter(s => named.has(local(s.id)))
    .map(s => ({ ...s, id: local(s.id) }) as InlineDataDoc);
  return withLastPorts(
    {
      ...definition,
      inputs,
      outputs,
      params,
      pair,
      sheet: doc as unknown as ChainDoc['sheet'],
      sources: own,
      view: {
        ...definition.view,
        zoom: sheet.viewport.zoom,
        pan: { ...definition.view.pan, x: sheet.viewport.x, y: sheet.viewport.y },
      },
    },
    definition
  );
}

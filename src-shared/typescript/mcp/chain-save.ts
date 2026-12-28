/**
 * `save_chain`: nodes of a sheet moved into a new chain, as the canvas's Collapse does. Its
 * definition goes into the document's chains, and an instance of it takes the nodes' place, the
 * wires that crossed in and out kept on its ports. The user's chain library is never written
 */
import { chainRefusal, commitDefinition, newChainId } from '../tools/bitsmixer/chain-edit';
import { chainPortLabel } from '../tools/bitsmixer/chain-texts';
import {
  isEmbedded,
  type EmbeddedDataDoc,
  type ManifestDoc,
  type SourceDoc,
} from '../format/bitsmixer/schema';
import { collapseSelection, type CollapseRefusal } from '../tools/bitsmixer/edit/collapse';
import {
  chainSources,
  sourceInChain,
  type ChainValues,
  type Values,
} from '../tools/bitsmixer/edit/chain-values';
import { collapseEnv, measuredSources } from '../tools/bitsmixer/edit/collapse-env';
import * as edits from '../tools/bitsmixer/edit/document-edits';
import { encodingOf } from '../tools/bitsmixer/encodings/encodings';
import { nextNodeId } from '../tools/bitsmixer/edit/new-node';
import { lookOf } from '../tools/bitsmixer/input-look';
import { isEffectOp } from '../tools/bitsmixer/ops';
import { unnamedNodeTitle } from '../tools/bitsmixer/node-titles';
import { chainPorts } from '../tools/bitsmixer/projection/chain-interface';
import { givenName } from '../tools/bitsmixer/projection/node-names';
import { nodeSources } from '../tools/bitsmixer/projection/node-sources';
import type { BmUiNode } from '../tools/bitsmixer/projection/sheet';
import { typeWords } from '../tools/bitsmixer/type-words';
import type { ValueBytes } from '../headless/bitsmixer/embedded';
import { say } from '../headless/texts';

/** A port of the new chain. Typed `list<…>`, it takes only lists */
interface SavedPort {
  port: string;
  name: string;
  type: string;
}

export type SavedChain =
  | {
      instance: string;
      chain: string;
      inputs: SavedPort[];
      outputs: SavedPort[];
      omitted: string[];
      manifest: ManifestDoc;
    }
  | { refused: string };

const tr = say as unknown as (key: string, values?: Record<string, unknown>) => string;

/** The words of a refusal of Collapse's or of the chain's rules, as the canvas says them */
const words = (refusal: CollapseRefusal | { key: string; values?: Record<string, unknown> }) =>
  tr(refusal.key, refusal.values);

const nodeTitle = (node: BmUiNode) => givenName(node) ?? unnamedNodeTitle(node, undefined);

const embeddedData = (ref: SourceDoc | undefined): ref is EmbeddedDataDoc =>
  ref?.kind === 'data' && isEmbedded(ref);

/** The nodes as a new chain, the document as it was; or why they can't be one */
function collapsed(
  doc: edits.EditedDocument,
  sheet: string,
  ids: readonly string[],
  name: string,
  values: Values
) {
  const on = edits.sheetOf(doc, sheet);
  const sourceOf = edits.sourcesOf(doc);
  const instanceId = `n${Math.max(doc.nextIds.get(sheet) ?? 1, nextNodeId(on.nodes))}`;
  const result = collapseSelection(
    on,
    ids,
    collapseEnv({
      instanceId,
      name,
      sourceOf: chainSources(
        on.nodes.filter(n => ids.includes(n.id)),
        id => {
          const ref = sourceOf(id);
          const isUnread = embeddedData(ref);
          return ref && { held: { ref }, size: isUnread ? ref.size : null, isUnread };
        },
        values
      ),
      typeWords: type => typeWords(tr, type),
      nodeTitle,
      measured: sourceOf.drawn,
    })
  );
  if ('refusal' in result) return { refused: words(result.refusal) };
  const versions = [...doc.pool];
  const definition = { ...result.definition, id: result.definition.id || newChainId() };
  const own = chainRefusal(definition, versions, {
    isEffectOp,
    sizeOf: 'sizeOf' in values ? values.sizeOf : undefined,
    titleOf: id => {
      const node = on.nodes.find(n => n.id === id);
      return node && nodeTitle(node);
    },
  });
  if (own) return { refused: words(own) };
  const moved = on.nodes.filter(n => result.moved.includes(n.id));
  return { ...result, definition, versions, instanceId, moved };
}

/**
 * `saveChain` of nodes whose long values the document embeds, each read with `bytesOf`: none is
 * read when something else stops the chain, as a value that is too large does
 */
export async function saveChainWithValues(
  doc: edits.EditedDocument,
  sheet: string,
  ids: readonly string[],
  name: string,
  bytesOf: (ref: EmbeddedDataDoc) => Promise<ValueBytes>
): Promise<SavedChain> {
  const tried = collapsed(doc, sheet, ids, name, measuredSources());
  if (tried.refused !== undefined) return { refused: tried.refused };
  const sourceOf = edits.sourcesOf(doc);
  const values = new Map<string, SourceDoc>();
  for (const node of tried.moved)
    for (const id of nodeSources(node)) {
      const ref = sourceOf(id);
      if (values.has(id) || !embeddedData(ref)) continue;
      const { mode, encoding } = lookOf(ref);
      const bytes = mode === 'text' && !encodingOf(encoding) ? null : await bytesOf(ref);
      if (bytes === null || bytes === 'damaged') {
        const why = bytes ?? 'unreadable';
        return {
          refused: tr(`tools.bitsmixer.collapse.refused.${why}`, { node: nodeTitle(node) }),
        };
      }
      values.set(id, await sourceInChain(ref, bytes));
    }
  return saveChain(doc, sheet, ids, name, values);
}

/**
 * The document with `ids` of `sheet` in a new chain named `name`, and the manifest it writes; or why
 * it can't be. `doc` is changed only when it can
 */
export function saveChain(
  doc: edits.EditedDocument,
  sheet: string,
  ids: readonly string[],
  name: string,
  values: ChainValues = new Map()
): SavedChain {
  const result = collapsed(doc, sheet, ids, name, values);
  if (result.refused !== undefined) return { refused: result.refused };
  const { definition, versions, instanceId, moved } = result;
  const commit = commitDefinition({ versions, bases: {} }, null, definition);
  doc.sheets = doc.sheets.map(s => (s.id === sheet ? { ...s, ...result.outer } : s));
  doc.touched.add(sheet);
  doc.nextIds.set(sheet, Number(instanceId.slice(1)) + 1);
  const read = new Set(doc.sheets.flatMap(s => s.nodes.flatMap(nodeSources)));
  const gone = new Set(moved.flatMap(nodeSources).filter(s => !read.has(s)));
  doc.sources = doc.sources.filter(s => !gone.has(s.id));
  const manifest = edits.editedManifest(doc);
  manifest.chains = [...(doc.base.chains ?? []), commit.version];
  const { inputs, outputs } = chainPorts(commit.version);
  const port = (one: (typeof inputs)[number] | (typeof outputs)[number]): SavedPort => ({
    port: one.port,
    name: chainPortLabel(commit.version, one),
    type: one.valueType,
  });
  return {
    instance: instanceId,
    chain: commit.version.id,
    inputs: inputs.map(port),
    outputs: outputs.map(port),
    omitted: result.omitted,
    manifest,
  };
}

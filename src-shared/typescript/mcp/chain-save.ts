/**
 * `save_chain`: nodes of a sheet moved into a new chain, as the canvas's Collapse does. Its
 * definition goes into the document's chains, and an instance of it takes the nodes' place, the
 * wires that crossed in and out kept on its ports. The user's chain library is never written
 */
import { chainRefusal, commitDefinition, newChainId } from '../tools/bitsmixer/chain-edit';
import type { ManifestDoc } from '../format/bitsmixer/schema';
import { collapseSelection, type CollapseRefusal } from '../tools/bitsmixer/edit/collapse';
import { collapseEnv } from '../tools/bitsmixer/edit/collapse-env';
import * as edits from '../tools/bitsmixer/edit/document-edits';
import { estimatedSize } from '../tools/bitsmixer/edit/node-sizes';
import { nextNodeId } from '../tools/bitsmixer/edit/new-node';
import { isEffectOp } from '../tools/bitsmixer/ops';
import { unnamedNodeTitle } from '../tools/bitsmixer/node-titles';
import { givenName } from '../tools/bitsmixer/projection/node-names';
import { nodeSources } from '../tools/bitsmixer/projection/node-sources';
import type { BmUiNode } from '../tools/bitsmixer/projection/sheet';
import { typeWords } from '../tools/bitsmixer/type-words';
import { say } from '../headless/texts';

export type SavedChain =
  | { instance: string; chain: string; omitted: string[]; manifest: ManifestDoc }
  | { refused: string };

const tr = say as unknown as (key: string, values?: Record<string, unknown>) => string;

/** The words of a refusal of Collapse's or of the chain's rules, as the canvas says them */
const words = (refusal: CollapseRefusal | { key: string; values?: Record<string, unknown> }) =>
  tr(refusal.key, refusal.values);

/**
 * The document with `ids` of `sheet` in a new chain named `name`, and the manifest it writes; or why
 * it can't be. `doc` is changed only when it can
 */
export function saveChain(
  doc: edits.EditedDocument,
  sheet: string,
  ids: readonly string[],
  name: string
): SavedChain {
  const on = edits.sheetOf(doc, sheet);
  const byId = new Map(doc.sources.map(s => [s.id, s]));
  const instanceId = `n${Math.max(doc.nextIds.get(sheet) ?? 1, nextNodeId(on.nodes))}`;
  const nodeTitle = (node: BmUiNode) => givenName(node) ?? unnamedNodeTitle(node, undefined);
  const result = collapseSelection(
    on,
    ids,
    collapseEnv({
      instanceId,
      name,
      sourceOf: id => {
        const ref = byId.get(id);
        return ref && { ref };
      },
      typeWords: type => typeWords(tr, type),
      nodeTitle,
      sizeOf: node => estimatedSize(node),
    })
  );
  if ('refusal' in result) return { refused: words(result.refusal) };
  const versions = [...doc.pool];
  const definition = { ...result.definition, id: result.definition.id || newChainId() };
  const own = chainRefusal(definition, versions, { isEffectOp });
  if (own) return { refused: words(own) };
  const commit = commitDefinition({ versions, bases: {} }, null, definition);
  const moved = on.nodes.filter(n => result.moved.includes(n.id));
  doc.sheets = doc.sheets.map(s =>
    s.id === sheet ? { ...s, nodes: result.outer.nodes, edges: result.outer.edges } : s
  );
  doc.touched.add(sheet);
  doc.nextIds.set(sheet, Number(instanceId.slice(1)) + 1);
  const read = new Set(doc.sheets.flatMap(s => s.nodes.flatMap(nodeSources)));
  const gone = new Set(moved.flatMap(nodeSources).filter(s => !read.has(s)));
  doc.sources = doc.sources.filter(s => !gone.has(s.id));
  const manifest = edits.editedManifest(doc);
  manifest.chains = [...(doc.base.chains ?? []), commit.version];
  return {
    instance: instanceId,
    chain: commit.version.id,
    omitted: result.omitted,
    manifest,
  };
}

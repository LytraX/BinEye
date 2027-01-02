/**
 * A manifest read as a document's is, and the nodes of one that a document looks for.
 */
import { parseManifest as readManifest, type ManifestDoc } from '@shared/format/bitsmixer';
import { specOf } from '@shared/tools/bitsmixer/ops';
import { secretNamesIn } from '@shared/tools/bitsmixer/projection/secret';
import { pinEntryForms } from '@shared/tools/bitsmixer/links/save-bindings';

/** A manifest read as a document's is (an Open's, an import's) */
export function parseManifest(input: unknown) {
  return readManifest(input, { isEffectOp: op => specOf(op)?.purity === 'effect' });
}

export function saveNodeIds(manifest: ManifestDoc): string[] {
  return manifest.sheets.flatMap(sheet =>
    sheet.nodes.filter(n => n.type === 'monitor' && n.monitorType === 'save').map(n => n.id)
  );
}

export const secretNamesOf = ({ sheets, variables }: ManifestDoc): string[] => [
  ...secretNamesIn(
    sheets.flatMap(sheet => sheet.nodes),
    variables
  ),
];

/**
 * Each sheet's monitors the sidebar can show (Save to file isn't one), in every form a pin of one is
 * stored in: what its pins entries may name
 */
export function pinnableMonitors(manifest: ManifestDoc): Record<string, string[]> {
  return Object.fromEntries(
    manifest.sheets.map(sheet => [
      sheet.id,
      sheet.nodes.flatMap(n => {
        if (n.type !== 'monitor' || n.monitorType === 'save') return [];
        return pinEntryForms(n.id, n.monitorType === 'report');
      }),
    ])
  );
}

/**
 * Whether the document's sheets name a source: by its id as a whole text, wherever it is, so a
 * place that only a newer version knows counts too. A chain's definition names its own sources only
 */
export function sourceUse({ sources: _sources, chains: _chains, ...rest }: ManifestDoc) {
  const text = JSON.stringify(rest);
  return (id: string): boolean => text.includes(JSON.stringify(id));
}

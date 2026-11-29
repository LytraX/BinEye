/**
 * The built-in chains this build ships (bitsmixer-chains.md 2.8): each chain folder of
 * src-shared/ops/ (its chain.json and definition.json, bundled as the op specs are) as the document
 * entry a document embeds (4.1). The names are the English texts the op texts' generator merged
 * into `tools.bitsmixer.chains.<id>` (the build's virtual module), so a folder's texts.en.json is
 * bundled once.
 *
 * While no chain ships, both globs are empty and this is a few lines of code.
 */
import { bitsmixerTexts } from 'virtual:bitsmixer-ops';
import { builtInChainEntries, type ChainCardTexts } from '@shared/tools/bitsmixer/chain-entry';

const chainFiles = import.meta.glob<unknown>('../../../../../src-shared/ops/**/chain.json', {
  eager: true,
  import: 'default',
});
const definitionFiles = import.meta.glob<unknown>(
  '../../../../../src-shared/ops/**/definition.json',
  { eager: true, import: 'default' }
);

/** A chain's English texts, under the id's path in the texts' `chains` */
function textsOf(id: string): ChainCardTexts | undefined {
  let node: unknown = (bitsmixerTexts as Record<string, unknown>).chains;
  for (const part of id.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node as ChainCardTexts | undefined;
}

let entries: readonly Record<string, unknown>[] | null = null;

/** Every built-in chain's document entry, sorted by id */
export function builtInChains(): readonly Record<string, unknown>[] {
  entries ??= builtInChainEntries(chainFiles, definitionFiles, textsOf);
  return entries;
}

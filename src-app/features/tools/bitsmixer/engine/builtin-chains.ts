/**
 * The built-in chains this build ships (bitsmixer-chains.md 2.8): each chain folder of
 * src-shared/ops/ (its chain.json and definition.json, bundled as the op specs are) as the document
 * entry a document embeds (4.1). The names are the English texts the op texts' generator merged
 * into `tools.bitsmixer.chains.<id>` (the build's virtual module), so a folder's texts.en.json is
 * bundled once.
 *
 * - **The fixtures' probe build** (`VITE_BM_BUILTIN_FIXTURES=1` in the shell that starts Vite; the
 *   config defines `__BM_BUILTIN_FIXTURES__`): the test fixture chains of
 *   src-shared/ops-fixtures/chains/ are built in too, with their own texts, so the lineage against
 *   BinEye can be proved while no chain ships. Without it they're not in the bundle.
 * - While no chain ships, the globs are empty and this is a few lines of code.
 *
 * Jest maps this module to scripts/jest/bitsmixer-builtin-chains.ts (no `import.meta.glob` there).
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

/** The fixtures' folders, only in the probe build (the constant drops them from any other) */
const fixtures = __BM_BUILTIN_FIXTURES__
  ? {
      chains: import.meta.glob<unknown>(
        '../../../../../src-shared/ops-fixtures/chains/**/chain.json',
        { eager: true, import: 'default' }
      ),
      definitions: import.meta.glob<unknown>(
        '../../../../../src-shared/ops-fixtures/chains/**/definition.json',
        { eager: true, import: 'default' }
      ),
      texts: import.meta.glob<unknown>(
        '../../../../../src-shared/ops-fixtures/chains/**/texts.en.json',
        { eager: true, import: 'default' }
      ),
    }
  : null;

/** A chain's English texts, under the id's path in the texts' `chains` */
function textsOf(id: string): ChainCardTexts | undefined {
  let node: unknown = (bitsmixerTexts as Record<string, unknown>).chains;
  for (const part of id.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return node as ChainCardTexts | undefined;
}

/** A fixture's texts, from its own folder: the generator merges only src-shared/ops/'s */
function fixtureTextsOf(id: string): ChainCardTexts | undefined {
  if (!fixtures) return undefined;
  const folderOf = (file: string) => file.slice(0, file.lastIndexOf('/'));
  for (const [file, chain] of Object.entries(fixtures.chains)) {
    if ((chain as { id?: string }).id !== id) continue;
    const texts = Object.entries(fixtures.texts).find(([t]) => folderOf(t) === folderOf(file));
    return texts?.[1] as ChainCardTexts | undefined;
  }
  return undefined;
}

let entries: readonly Record<string, unknown>[] | null = null;

/** Every built-in chain's document entry, sorted by id */
export function builtInChains(): readonly Record<string, unknown>[] {
  entries ??= [
    ...builtInChainEntries(chainFiles, definitionFiles, textsOf),
    ...(fixtures ? builtInChainEntries(fixtures.chains, fixtures.definitions, fixtureTextsOf) : []),
  ].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return entries;
}

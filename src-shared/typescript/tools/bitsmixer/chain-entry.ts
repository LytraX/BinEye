/**
 * A built-in chain's document entry (bitsmixer-chains.md 4.1): its folder's definition.json with
 * the id, hash and history of chain.json and the card from chain.json and the English texts. The
 * page lists and embeds these; the folders' check (chain-spec.ts) reads the same entries.
 *
 * No imports: the page's bundle of built-in chains (engine/builtin-chains.ts) costs only this
 * file's few lines while no chain ships.
 */

/** chain.json's fields the entry takes (chain-spec.ts has the file's schema) */
export interface ChainIdentity {
  id: string;
  category: string;
  aliases?: string[];
  hash: string;
  history: string[];
}

/** texts.en.json's fields the card takes */
export interface ChainCardTexts {
  title: string;
  description: string;
  detail?: string;
}

/** The entry: the definition's fields, then the identity and the card. A built-in chain's colour is its category's */
export function builtInChainEntry(
  chain: ChainIdentity,
  definition: unknown,
  texts: ChainCardTexts
): Record<string, unknown> {
  const def =
    definition !== null && typeof definition === 'object' && !Array.isArray(definition)
      ? (definition as Record<string, unknown>)
      : {};
  return {
    ...def,
    id: chain.id,
    hash: chain.hash,
    history: chain.history,
    card: {
      name: texts.title,
      description: texts.description,
      ...(texts.detail ? { detail: texts.detail } : {}),
      aliases: chain.aliases ?? [],
      category: chain.category,
      colour: null,
    },
  };
}

const folderOf = (file: string) => file.slice(0, file.lastIndexOf('/'));

/**
 * The entries of the chain folders a bundler found: chain.json and definition.json by path (as
 * `import.meta.glob` gives them), the texts by chain id. A folder without its definition or its
 * texts gives none (the folders' check refuses it before it ships). Sorted by id
 */
export function builtInChainEntries(
  chainFiles: Record<string, unknown>,
  definitionFiles: Record<string, unknown>,
  textsOf: (id: string) => ChainCardTexts | undefined
): Record<string, unknown>[] {
  const definitions = new Map(
    Object.entries(definitionFiles).map(([file, def]) => [folderOf(file), def])
  );
  const entries: Record<string, unknown>[] = [];
  for (const [file, raw] of Object.entries(chainFiles)) {
    const chain = raw as ChainIdentity;
    const definition = definitions.get(folderOf(file));
    const texts = textsOf(chain.id);
    if (definition === undefined || !texts) continue;
    entries.push(builtInChainEntry(chain, definition, texts));
  }
  return entries.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

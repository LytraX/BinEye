/**
 * BitsMixer's built-in chains (bitsmixer-chains.md 2.8): a folder beside the ops,
 * `src-shared/ops/<category>/<name>/`, with `chain.json` (the identity), `definition.json` (the
 * definition in the document's shape), `texts.en.json` (the names) and `vectors/*.json`.
 *
 * - `chainFileSchema` is chain.json's shape. The JSON Schema `src-shared/ops/chain.schema.json`
 *   (for editors) is generated from it by `scripts/bitsmixer/write-op-schema.mjs`, as op.schema.json
 *   is from op-spec.ts.
 * - `builtInChainEntry` (chain-entry.ts) makes a folder's document entry (bitsmixer-chains.md
 *   4.1): what a document embeds, and what the page lists.
 * - `checkBuiltInChains` is the folders' check: each problem names its folder. Jest runs it over
 *   `src-shared/ops/` (chain-spec.test.ts).
 *
 * No Node imports: the page's bundle uses the entry, the generators and Jest the check.
 */
import { z } from 'zod';
import {
  readChains,
  type ChainEntry,
  type ChainNotice,
  type ChainRead,
} from '../../format/bitsmixer/chains';
import { ChainSchema, type ChainDoc } from '../../format/bitsmixer/schema';
import { builtInChainEntry, type ChainIdentity } from './chain-entry';
import { CATEGORIES, OP_ID, TOOLTIP_MAX, type OpSpec } from './op-spec';

const HASH = /^sha256:[0-9a-f]{64}$/;

/** chain.json: the identity and the part of the card that isn't text */
export const chainFileSchema = z.strictObject({
  $schema: z.string().optional(),
  /** `<category>.<family>.<name>`: never reused, never renamed, as an op's */
  id: z.string().regex(OP_ID, "isn't op-style (<category>.<family>.<name>)"),
  category: z.enum(CATEGORIES),
  /** Extra search words, as an op's */
  aliases: z.array(z.string().min(1)).optional(),
  /** The first BinEye that ships it */
  since: z.string().regex(/^\d+\.\d+\.\d+$/),
  /** This version's hash: SHA-256 of the definition's canonical form */
  hash: z.string().regex(HASH),
  /**
   * The hashes that releases shipped before this one, newest first. A document only ever holds one
   * of those, so a hash the definition had between two releases isn't here: the first change after a
   * release adds that release's hash, and none is taken away (the version check, chain-bump.mjs)
   */
  history: z.array(z.string().regex(HASH)).max(64),
});

export type ChainFile = z.infer<typeof chainFileSchema>;

const labelled = z.strictObject({
  label: z.string().min(1),
  tooltip: z.string().min(1).max(TOOLTIP_MAX),
});

/** texts.en.json of a chain: the card's title and description, each port's and promoted parameter's */
export const chainTextsSchema = z.strictObject({
  title: z.string().min(1).max(64),
  description: z.string().min(1),
  /** The hover's second paragraph */
  detail: z.string().min(1).optional(),
  ports: z.record(z.string(), labelled),
  params: z.record(z.string(), labelled),
});

export type ChainTexts = z.infer<typeof chainTextsSchema>;

/** chain.json's JSON Schema, for editors */
export function chainSchemaJson(): Record<string, unknown> {
  const schema = z.toJSONSchema(chainFileSchema, { target: 'draft-2020-12' });
  return {
    $schema: schema.$schema,
    $id: 'https://bineye.lytrax.io/schemas/bitsmixer/chain.schema.json',
    title: "A BitsMixer built-in chain's identity (chain.json)",
    description:
      'Generated from src-shared/typescript/tools/bitsmixer/chain-spec.ts by scripts/bitsmixer/write-op-schema.mjs. Edit the zod schema, not this file.',
    ...Object.fromEntries(Object.entries(schema).filter(([k]) => k !== '$schema')),
  };
}

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}

export { builtInChainEntry };

/** One folder as the check reads it: each file's JSON, undefined when the file isn't there */
export interface ChainFolder {
  /** The folder, relative to the root the check reads (`encode/pem-strip-decode`) */
  rel: string;
  /** The folder holds an op.json too */
  hasOp?: boolean;
  chain: unknown;
  definition: unknown;
  texts: unknown;
  vectors: { file: string; doc: unknown }[];
}

/** The ops of the tree a chain may use */
export interface OpCatalog {
  ids: ReadonlySet<string>;
  /** Every op's alias, with its op's id */
  aliases: ReadonlyMap<string, string>;
  isEffect(op: string): boolean;
}

/** The catalogue of a tree's ops from their specs (loadOps' in Node, the build's on the page) */
export function opCatalog(
  specs: readonly Pick<OpSpec, 'id' | 'aliases' | 'purity' | 'shape'>[]
): OpCatalog {
  const aliases = new Map<string, string>();
  for (const spec of specs) for (const a of spec.aliases ?? []) aliases.set(a, spec.id);
  const effects = new Set(
    specs.filter(s => s.purity === 'effect' || s.shape === 'effect').map(s => s.id)
  );
  return { ids: new Set(specs.map(s => s.id)), aliases, isEffect: op => effects.has(op) };
}

/** A parse's first issue: its path and its message (zod's errors, the full and the mini one's) */
function issues(error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[];
}): string {
  const first = error.issues[0];
  return first ? `${first.path.map(String).join('.') || '(root)'}: ${first.message}` : '';
}

/** The file of a folder that holds an entry's field: chain.json, texts.en.json or definition.json */
function fileOf(field: unknown): string {
  if (field === 'id' || field === 'hash' || field === 'history') return 'chain.json';
  if (field === 'card') return 'texts.en.json';
  return 'definition.json';
}

const HASH_OF = (v: unknown) => (typeof v === 'string' && HASH.test(v) ? v : undefined);

/**
 * A folder's chain.json and definition.json as the document entry the page hashes, parsed with
 * the document's schema (ChainSchema) first. A malformed file is a problem naming the file and
 * the field, never a crash of what hashes it. The card is the id's alone: it isn't in the hash.
 *
 * `baseOf`: chain.json is a base's, read for its hash only (the id is the tree's), so a field
 * chain.json gains later never refuses an older base
 */
export function parseChainEntry(
  chain: unknown,
  definition: unknown,
  { baseOf }: { baseOf?: string } = {}
): { entry: ChainDoc } | { problem: string } {
  let identity: ChainIdentity;
  if (baseOf !== undefined) {
    const hash = HASH_OF(fields(chain)?.hash);
    if (!hash) return { problem: 'chain.json: hash: expected a sha256:<64 hex digits> hash' };
    identity = { id: baseOf, category: 'chain', hash, history: [] };
  } else {
    const c = chainFileSchema.safeParse(chain);
    if (!c.success) return { problem: `chain.json: ${issues(c.error)}` };
    identity = c.data;
  }
  const entry = builtInChainEntry(identity, definition, {
    title: identity.id,
    description: identity.id,
  });
  // The card isn't hashed: a base's category, unknown here, is left out
  if (baseOf !== undefined) delete (entry.card as Fields).category;
  const parsed = ChainSchema.safeParse(entry);
  if (parsed.success) return { entry: parsed.data as ChainDoc };
  const first = parsed.error.issues[0];
  return { problem: `${fileOf(first?.path[0])}: ${issues(parsed.error)}` };
}

/** What a built-in chain folder holds, as loadChains gives it */
export interface ChainFiles {
  chain: unknown;
  definition: unknown;
  texts: unknown;
}

/**
 * The folders read together as a document reads its entries (readChains): a nested instance is
 * another folder by id and hash, and each definition is rehashed after the chains inside it.
 * Each folder gives its resolved definition, or one problem naming the file. The reader resolves
 * the nested instances (`read.instance`), so no caller walks them again
 */
export function readBuiltInChains(
  folders: readonly ChainFiles[],
  ops: Pick<OpCatalog, 'isEffect'>
): { read: ChainRead; results: ({ definition: ChainDoc } | { problem: string })[] } {
  const parsed = folders.map(f => parseChainEntry(f.chain, f.definition));
  const entries = folders.map((f, k) => {
    const texts = chainTextsSchema.safeParse(f.texts);
    const p = parsed[k];
    const id = 'entry' in p ? p.entry.id : String(fields(f.chain)?.id);
    return builtInChainEntry(
      f.chain as ChainIdentity,
      f.definition,
      texts.success ? texts.data : { title: id, description: id }
    );
  });
  const read = readChains(entries, { isEffectOp: op => ops.isEffect(op) });
  const results = read.entries.map((entry, k) => {
    const p = parsed[k];
    if ('problem' in p) return { problem: p.problem };
    if ('reason' in entry)
      return { problem: `definition.json is refused: ${noticeText(entry.reason)}` };
    return { definition: entry.definition };
  });
  return { read, results };
}

/** The resolved entries a definition's chain nodes name, by node id */
export function nestedChains(read: ChainRead, definition: ChainDoc): Map<string, ChainEntry> {
  const out = new Map<string, ChainEntry>();
  for (const node of definition.sheet.nodes) {
    if (node.type !== 'chain') continue;
    const { entry } = read.instance(node);
    if (entry) out.set(String(node.id), entry);
  }
  return out;
}

/** A reader's notice in one line: its code and its values, the chain's name aside */
export function noticeText(notice: ChainNotice): string {
  const code = notice.key.slice('tools.bitsmixer.document.chain.'.length);
  const { name: _name, ...values } = notice.values;
  const detail = Object.entries(values)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
  return detail ? `${code} (${detail})` : code;
}

interface Read {
  folder: ChainFolder;
  chain: ChainFile;
  texts?: ChainTexts;
  entry: Fields;
}

/**
 * The folders' problems, each starting with its folder: the identity (op-style, unique against
 * the other chains, the ops' ids and their aliases), the definition (the document's schema, 1.4,
 * nesting by id and hash among these folders), the inner ops, the recorded hash, the texts, the
 * vectors
 */
export function checkBuiltInChains(folders: readonly ChainFolder[], ops: OpCatalog): string[] {
  const problems: string[] = [];
  const reads: Read[] = [];
  const ids = new Map<string, string>();
  for (const folder of folders) {
    const say = (s: string) => problems.push(`${folder.rel}: ${s}`);
    if (folder.hasOp) say('has chain.json and op.json: a folder is a chain or an op, never both');
    const parsed = chainFileSchema.safeParse(folder.chain);
    if (!parsed.success) {
      say(`chain.json: ${issues(parsed.error)}`);
      continue;
    }
    const chain = parsed.data;
    const category = folder.rel.split('/')[0];
    if (chain.id.split('.')[0] !== category || chain.category !== category)
      say(`the id and the category must start with the folder ${category}`);
    const other = ids.get(chain.id);
    if (other) say(`the id ${chain.id} is also ${other}'s`);
    else ids.set(chain.id, folder.rel);
    if (ops.ids.has(chain.id)) say(`the id ${chain.id} is an op's id`);
    const aliasOf = ops.aliases.get(chain.id);
    if (aliasOf) say(`the id ${chain.id} is an alias of ${aliasOf}`);
    if (folder.definition === undefined) say('definition.json is missing');
    let texts: ChainTexts | undefined;
    if (folder.texts === undefined) say('texts.en.json is missing');
    else {
      const t = chainTextsSchema.safeParse(folder.texts);
      if (t.success) texts = t.data;
      else say(`texts.en.json: ${issues(t.error)}`);
    }
    if (folder.definition === undefined) continue;
    const entry = builtInChainEntry(
      chain,
      folder.definition,
      texts ?? { title: chain.id, description: chain.id, ports: {}, params: {} }
    );
    reads.push({ folder, chain, texts, entry });
  }

  // Every chain read together: a nested instance names another of these folders by id and hash
  const read = readChains(
    reads.map(r => r.entry),
    { isEffectOp: op => ops.isEffect(op) }
  );
  reads.forEach((r, k) => {
    const say = (s: string) => problems.push(`${r.folder.rel}: ${s}`);
    const result = read.entries[k];
    const def = fields(r.folder.definition) ?? {};
    for (const key of ['id', 'hash', 'history', 'card']) {
      if (key in def) say(`definition.json has ${key}: it's chain.json's and the texts'`);
    }
    // The inner ops: by the stored nodes, whatever else the definition gets wrong
    const sheet = fields(def.sheet);
    const nodes = Array.isArray(sheet?.nodes) ? sheet.nodes.map(fields) : [];
    for (const node of nodes) {
      if (node?.type === 'op' && typeof node.op === 'string' && !ops.ids.has(node.op))
        say(`node ${String(node.id)} uses the op ${node.op}, which isn't in this tree`);
    }
    const converted = Array.isArray(sheet?.convertedEdges) ? sheet.convertedEdges : [];
    for (const edge of converted) {
      const op = fields(fields(edge)?.converter)?.op;
      if (typeof op === 'string' && !ops.ids.has(op))
        say(`a wire's converter uses the op ${op}, which isn't in this tree`);
    }
    if ('reason' in result) {
      const code = result.reason.key.slice('tools.bitsmixer.document.chain.'.length);
      if (code === 'missing')
        say(
          `uses the chain ${String(result.reason.values.nested)} at ${String(result.reason.values.hash)}, which isn't a built-in chain in this tree`
        );
      else say(`definition.json is refused: ${noticeText(result.reason)}`);
      return;
    }
    // The reader hashes the definition with the page's code (a nested instance at the hash its
    // own folder computes), so a recorded hash it didn't confirm is wrong
    const definition = result.definition;
    if (r.chain.hash !== definition.hash)
      say(`chain.json's hash ${r.chain.hash} isn't the definition's, ${definition.hash}`);

    const portNames = new Map<string, string>();
    for (const node of definition.sheet.nodes) {
      if (node.type === 'chainInput' || node.type === 'chainOutput')
        portNames.set(String(node.port), String(node.name));
    }
    const paramNames = new Map(definition.params.map(p => [p.id, p.name]));
    if (r.texts) {
      const covers = (what: string, names: Map<string, string>, given: ChainTexts['ports']) => {
        for (const [id, name] of names) {
          const text = given[id];
          if (!text) say(`texts.en.json has no ${what} ${id}`);
          else if (text.label !== name)
            say(
              `texts.en.json's ${what} ${id} is "${text.label}", the definition's name "${name}"`
            );
        }
        for (const id of Object.keys(given)) {
          if (!names.has(id)) say(`texts.en.json names the ${what} ${id}, which the chain hasn't`);
        }
      };
      covers('port', portNames, r.texts.ports);
      covers('parameter', paramNames, r.texts.params);
    }

    const inputs = new Set(definition.inputs.map(p => p.port));
    const outputs = new Set(definition.outputs.map(p => p.port));
    let cases = 0;
    for (const { file, doc } of r.folder.vectors) {
      const v = fields(doc);
      if (typeof v?.source !== 'string' || !v.source) say(`vectors/${file} names no source`);
      const list = Array.isArray(v?.cases) ? v.cases : [];
      if (!list.length) say(`vectors/${file} has no cases`);
      for (const raw of list) {
        cases++;
        const c = fields(raw) ?? {};
        const where = `vectors/${file}: "${String(c.name)}"`;
        for (const port of Object.keys(fields(c.in) ?? {}))
          if (!inputs.has(port)) say(`${where} gives ${port}, which isn't a Chain input`);
        for (const id of Object.keys(fields(c.params) ?? {}))
          if (!paramNames.has(id)) say(`${where} sets ${id}, which isn't a promoted parameter`);
        for (const port of Object.keys(fields(c.out) ?? {}))
          if (!outputs.has(port)) say(`${where} expects ${port}, which isn't a Chain output`);
        if ((c.out === undefined) === (c.error === undefined))
          say(`${where} needs out or error, one of them`);
      }
    }
    if (!cases) say('has no vectors');
  });
  return problems;
}

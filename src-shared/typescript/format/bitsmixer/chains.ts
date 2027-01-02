import {
  CHAIN_DEF_VERSION,
  CHAIN_HISTORY_LIMIT,
  ChainInputNodeSchema,
  ChainNodeSchema,
  ChainOutputNodeSchema,
  ChainSchema,
  ID_PATTERN,
  InlineDataSchema,
  OpaqueNodeSchema,
  isBuiltInChainId,
  nodeSchemaOf,
  type ChainDoc,
  type ChainInputNodeDoc,
  type ChainNodeDoc,
  isNewerChainPart,
  type EdgeDoc,
  type ManifestDoc,
  type NodeDoc,
} from './schema';
import { isPairedHex } from './chain-constants';
import { sha256 } from './sha256';
import { REPORT_IMAGE_MAX, sourceReferences } from './source-references';

export const CHAIN_MAX_DEPTH = 16;
export const CHAIN_CONSTANT_MAX_BYTES = 64 * 1024;
export const CHAIN_CONSTANTS_MAX_BYTES = 1024 * 1024;

type Fields = Record<string, unknown>;
type ChainVersion = Pick<ChainDoc, 'hash' | 'history'>;
type Ref = Pick<ChainNodeDoc, 'chain' | 'hash'>;

function fields(value: unknown): Fields | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sortedJson).join(',')}]`;
  const object = fields(value);
  if (!object) return JSON.stringify(value) ?? 'null';
  const entries = Object.keys(object)
    .filter(key => object[key] !== undefined)
    .sort()
    .map(key => `${JSON.stringify(key)}:${sortedJson(object[key])}`);
  return `{${entries.join(',')}}`;
}

function without(value: Fields, keys: readonly string[]): Fields {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
}

function end({ node, port }: EdgeDoc['from']) {
  return { node, port };
}

/** Follow the first wire into each reroute and retain the converter at the receiving segment. */
export function canonicalWires(sheet: ChainDoc['sheet']): Fields[] {
  const reroutes = new Set(
    sheet.nodes.filter(node => node.type === 'reroute').map(node => node.id)
  );
  const converted = new Set<EdgeDoc>(sheet.convertedEdges);
  const receivers = new Map<string, EdgeDoc>();
  const rerouteInputs = new Map<string, EdgeDoc['from']>();
  for (const edge of [...sheet.edges, ...(sheet.convertedEdges ?? [])]) {
    const key = JSON.stringify([edge.to.node, edge.to.port]);
    if (receivers.has(key)) continue;
    receivers.set(key, edge);
    if (edge.to.port === 'in' && reroutes.has(edge.to.node))
      rerouteInputs.set(edge.to.node, edge.from);
  }
  const starts = new Map<string, EdgeDoc['from'] | undefined>();
  const startOf = (source: EdgeDoc['from']) => {
    const path: string[] = [];
    let from: EdgeDoc['from'] | undefined = source;
    while (from && reroutes.has(from.node)) {
      if (starts.has(from.node)) {
        from = starts.get(from.node);
        break;
      }
      path.push(from.node);
      starts.set(from.node, undefined);
      from = rerouteInputs.get(from.node);
    }
    for (const node of path) starts.set(node, from);
    return from;
  };
  const wires = [];
  for (const edge of receivers.values()) {
    if (reroutes.has(edge.to.node)) continue;
    const from = startOf(edge.from);
    if (!from) continue;
    const converter = converted.has(edge) ? fields(edge.converter) : undefined;
    const wire = {
      from: end(from),
      to: end(edge.to),
      ...(converter ? { converter: without(converter, ['opVersion']) } : {}),
    };
    wires.push({ wire, key: sortedJson(wire) });
  }
  return wires.sort((a, b) => compare(a.key, b.key)).map(({ wire }) => wire);
}

/**
 * A node as the hash sees it: without its layout, its name (whatever its kind) and a port node's
 * order. A name only says what a node is for, so naming one makes no new version
 */
export function canonicalNode(node: ChainDoc['sheet']['nodes'][number]): Fields {
  const layout = ['x', 'y', 'width', 'height', 'name'];
  if (node.type === 'op') layout.push('opVersion', 'advanced');
  if (node.type === 'chainInput' || node.type === 'chainOutput') layout.push('order');
  return without(node, layout);
}

/** The compact, key-sorted JSON of a value, as the hash writes it */
export function canonicalJson(value: unknown): string {
  return sortedJson(value);
}

/** The definition fields used to identify a version. */
export function canonicalChainFields(chain: ChainDoc) {
  const nodes = chain.sheet.nodes
    .filter(node => node.type !== 'reroute')
    .sort((a, b) => compare(a.id, b.id))
    .map(canonicalNode);
  const params = [...chain.params]
    .sort((a, b) => compare(a.id, b.id))
    .map(param => ({
      ...without(param, ['name', 'order']),
      targets: [...param.targets].sort(
        (a, b) => compare(a.node, b.node) || compare(a.param, b.param)
      ),
    }));
  return {
    nodes,
    wires: canonicalWires(chain.sheet),
    inputs: [...chain.inputs].sort((a, b) => compare(a.port, b.port)),
    outputs: [...chain.outputs].sort((a, b) => compare(a.port, b.port)),
    params,
    pair: chain.pair,
    sources: [...chain.sources]
      .sort((a, b) => compare(a.id, b.id))
      .map(source => without(source, ['view', 'name', 'origin'])),
  };
}

/** The compact, key-sorted JSON whose UTF-8 bytes name a definition's version. */
export function canonicalChain(chain: ChainDoc): string {
  return sortedJson(canonicalChainFields(chain));
}

export function hashChain(chain: ChainDoc): string {
  return `sha256:${sha256(new TextEncoder().encode(canonicalChain(chain)))}`;
}

/** Add the previous version and keep the newest ancestry first. */
export function chainHistory(previous: string, history: readonly string[]): string[] {
  return [...new Set([previous, ...history])].slice(0, CHAIN_HISTORY_LIMIT);
}

export function chainLineage(
  here: ChainVersion,
  source: ChainVersion
): 'same' | 'newerAtSource' | 'changedHere' | 'bothChanged' {
  if (here.hash === source.hash) return 'same';
  if (source.history.includes(here.hash)) return 'newerAtSource';
  if (here.history.includes(source.hash)) return 'changedHere';
  return 'bothChanged';
}

type NoticeCode =
  | 'schema'
  | 'newerVersion'
  | 'newerInstance'
  | 'file'
  | 'inline'
  | 'constant'
  | 'constants'
  | 'effect'
  | 'missingSource'
  | 'missing'
  | 'nested'
  | 'cycle'
  | 'depth'
  | 'outside';

/** A translation key and interpolation values can cross the format and UI boundary. */
export interface ChainNotice {
  key: `tools.bitsmixer.document.chain.${NoticeCode}`;
  values: Record<string, string | number>;
}

function notice(code: NoticeCode, name: string, values: ChainNotice['values'] = {}): ChainNotice {
  return { key: `tools.bitsmixer.document.chain.${code}`, values: { name, ...values } };
}

export interface ChainReadOptions {
  /** The host's catalog can identify effects even when the saved node contains only an op id. */
  isEffectOp?: (op: string) => boolean;
  /** The bytes of a value that a short text stands for, in a chain that is only measured */
  sizeOf?: (value: string) => number | undefined;
}

export function issueText(issues: readonly { path: PropertyKey[]; message: string }[]): string {
  const first = issues[0];
  return first ? `${first.path.map(String).join('.') || '(root)'}: ${first.message}` : '';
}

export function chainName(raw: unknown): string {
  const obj = fields(raw);
  const name = fields(obj?.card)?.name;
  if (typeof name === 'string' && name) return name;
  return typeof obj?.id === 'string' ? obj.id : 'Chain';
}

/** A text's bytes in UTF-8, as a chain's constants are counted */
export function bytesInText(value: string): number {
  return new TextEncoder().encode(value).length;
}

function constantBytes(form: string, value: unknown): number {
  if (typeof value === 'string') return form === 'hex' ? value.length / 2 : bytesInText(value);
  return bytesInText(sortedJson(value));
}

export function chainSourcesNamed(
  nodes: readonly {
    id: string;
    type: string;
    source?: unknown;
    monitorType?: unknown;
    images?: unknown;
  }[]
) {
  return nodes.flatMap(node => sourceReferences(node).map(ref => ({ ...ref, node: node.id })));
}

/** The sources named by the nodes this build reads: what an opaque node needs isn't known here */
export function readSources(nodes: readonly ChainDoc['sheet']['nodes'][number][]) {
  return chainSourcesNamed(nodes.filter(node => nodeSchemaOf(node) !== null));
}

function localChain(
  raw: unknown,
  options: ChainReadOptions
): { definition: ChainDoc } | ChainNotice {
  const name = chainName(raw);
  const version = fields(raw)?.defVersion;
  if (typeof version === 'number' && Number.isInteger(version) && version > CHAIN_DEF_VERSION)
    return notice('newerVersion', name, { version });
  const parsed = ChainSchema.safeParse(raw);
  const invalid = (detail: string) => notice('schema', name, { detail });
  if (!parsed.success) return invalid(issueText(parsed.error.issues));
  const chain = parsed.data;
  if (isBuiltInChainId(chain.id) && (!chain.card.category || chain.card.colour))
    return invalid('a built-in chain needs a category and uses its colour');

  const bytesOf = (form: string, value: unknown): number =>
    (typeof value === 'string' ? options.sizeOf?.(value) : undefined) ?? constantBytes(form, value);
  let total = 0;
  const count = (label: string, bytes: number) => {
    total += bytes;
    return bytes > CHAIN_CONSTANT_MAX_BYTES
      ? notice('constant', name, { label, bytes })
      : undefined;
  };
  const nodes: ChainDoc['sheet']['nodes'] = [];
  const byId = new Map<string, ChainDoc['sheet']['nodes'][number]>();
  const opIsEffect = (op: unknown) => typeof op === 'string' && options.isEffectOp?.(op);
  for (const node of chain.sheet.nodes) {
    if (node.type === 'source') return notice('file', name, { node: String(node.id) });
    if (node.type === 'monitor' && node.monitorType === 'save')
      return invalid('Save to file can only be used on a sheet');
    if (node.type === 'secret') return invalid('a Secret can only be used on a sheet');
    if (node.type === 'request.http') return invalid('an HTTP request can only be used on a sheet');
    if (node.type === 'variables') return invalid('Variables can only be used on a sheet');
    if (node.type === 'effect' || (node.type === 'op' && opIsEffect(node.op)))
      return notice('effect', name, { op: typeof node.op === 'string' ? node.op : 'effect' });
    // A port is the chain's interface: without it, nothing can be wired to an instance
    if (node.type !== 'chain' && isNewerChainPart(node))
      return notice('newerVersion', name, { version: String(node.kindVersion) });
    const schema =
      node.type === 'chain' && !isNewerChainPart(node)
        ? ChainNodeSchema
        : node.type === 'chainInput'
          ? ChainInputNodeSchema
          : node.type === 'chainOutput'
            ? ChainOutputNodeSchema
            : (nodeSchemaOf(node) ?? OpaqueNodeSchema);
    const result = schema.safeParse(node);
    if (!result.success)
      return invalid(`node ${String(node.id)}, ${issueText(result.error.issues)}`);
    const value = result.data;
    if (!ID_PATTERN.test(value.id) || byId.has(value.id))
      return invalid(`node id ${value.id} must be valid and unique`);
    if (schema === ChainInputNodeSchema) {
      const port = value as ChainInputNodeDoc;
      for (const field of ['default', 'test'] as const) {
        const constant = port[field];
        if (!constant) continue;
        const limit = count(
          `${port.port} ${field}`,
          bytesOf(port.valueType === 'bytes' ? constant.form : 'text', constant.value)
        );
        if (limit) return limit;
      }
    }
    if (value.type === 'numberInput' && typeof value.text === 'string') {
      const limit = count(value.id, bytesInText(value.text));
      if (limit) return limit;
    }
    nodes.push(value);
    byId.set(value.id, value);
  }

  const ports = new Map<string, string>();
  for (const [type, entries] of [
    ['chainInput', chain.inputs],
    ['chainOutput', chain.outputs],
  ] as const) {
    for (const entry of entries) {
      const node = byId.get(entry.node);
      if (ports.has(entry.port) || node?.type !== type || node.port !== entry.port)
        return invalid(`port ${entry.port} must name its unique ${type} node`);
      ports.set(entry.port, entry.node);
    }
  }
  for (const node of nodes) {
    if (
      (node.type === 'chainInput' || node.type === 'chainOutput') &&
      ports.get(String(node.port)) !== node.id
    )
      return invalid(`node ${node.id} has no matching interface port`);
  }
  if (chain.pair) {
    const from = byId.get(ports.get(chain.pair.from) ?? '');
    const to = byId.get(ports.get(chain.pair.to) ?? '');
    if (!from || !to || from.valueType !== to.valueType)
      return invalid('pair must name an input and an output of the same type');
  }
  const paramIds = new Set<string>();
  for (const param of chain.params) {
    if (paramIds.has(param.id)) return invalid(`promoted parameter ${param.id} must be unique`);
    paramIds.add(param.id);
    for (const target of param.targets) {
      const type = byId.get(target.node)?.type;
      if (type !== 'op' && type !== 'chain')
        return invalid(`promoted parameter ${param.id} must target an op node`);
    }
  }
  for (const edge of [...chain.sheet.edges, ...(chain.sheet.convertedEdges ?? [])]) {
    if (!byId.has(edge.from.node) || !byId.has(edge.to.node))
      return invalid(`wire ${edge.from.node} to ${edge.to.node} names a missing node`);
    const converter = fields(edge.converter);
    if (opIsEffect(converter?.op)) return notice('effect', name, { op: String(converter?.op) });
  }

  const sources: ChainDoc['sources'] = [];
  const sourceIds = new Set<string>();
  const named = chainSourcesNamed(nodes);
  const images = new Set(named.filter(ref => ref.kind === 'monitor.report').map(ref => ref.source));
  for (const ref of named) if (ref.kind !== 'monitor.report') images.delete(ref.source);
  for (const source of chain.sources) {
    if (source.kind !== 'data' || source.mode !== 'inline') {
      const { kind, id, size } = source;
      const isLarge = typeof size === 'number' && size > CHAIN_CONSTANT_MAX_BYTES;
      return kind === 'data' && isLarge && !images.has(String(id))
        ? notice('constant', name, { label: String(id), bytes: size })
        : notice('inline', name, { source: String(id) });
    }
    const result = InlineDataSchema.safeParse(source);
    if (!result.success)
      return invalid(`source ${String(source.id)}, ${issueText(result.error.issues)}`);
    const data = result.data;
    if (sourceIds.has(data.id)) return invalid(`source id ${data.id} must be unique`);
    if (data.form !== 'text' && (data.form !== 'hex' || !isPairedHex(data.value)))
      return invalid(`source ${data.id} must contain text or paired hex digits`);
    const bytes = bytesOf(data.form, data.value);
    const limit = images.has(data.id)
      ? bytes > REPORT_IMAGE_MAX
        ? notice('constant', name, { label: data.id, bytes })
        : undefined
      : count(data.id, bytes);
    if (limit) return limit;
    sourceIds.add(data.id);
    sources.push(data);
  }
  for (const { node, source } of readSources(nodes)) {
    if (!sourceIds.has(source)) return notice('missingSource', name, { node, source });
  }
  if (total > CHAIN_CONSTANTS_MAX_BYTES) return notice('constants', name, { bytes: total });
  return { definition: { ...chain, sheet: { ...chain.sheet, nodes }, sources } };
}

function refOf(value: unknown): Ref | undefined {
  const node = fields(value);
  if (node?.type === 'chain' && typeof node.chain === 'string' && typeof node.hash === 'string')
    return { chain: node.chain, hash: node.hash };
}

export function refKey({ chain, hash }: Ref): string {
  return JSON.stringify([chain, hash]);
}

export function entryKey(raw: unknown): string | undefined {
  const entry = fields(raw);
  if (typeof entry?.id === 'string' && typeof entry.hash === 'string')
    return refKey({ chain: entry.id, hash: entry.hash });
}

/** The chain references a definition's nodes hold, read from its raw entry (readable or not) */
export function nestedRefs(raw: unknown): Ref[] {
  const nodes = fields(fields(raw)?.sheet)?.nodes;
  return Array.isArray(nodes) ? nodes.flatMap(node => refOf(node) ?? []) : [];
}

export type ChainEntry =
  | { raw: unknown; reason: ChainNotice }
  | { raw: unknown; definition: ChainDoc; changedOutside?: ChainNotice };

interface Resolved {
  definition: ChainDoc;
  ids: ReadonlySet<string>;
  depth: number;
  /** This read found the content didn't match the recorded hash, and repaired it */
  repaired: boolean;
}

export interface ChainRead {
  /** Entries in manifest order, including any raw entries this reader cannot use. */
  entries: ChainEntry[];
  reference(ref: Ref): ChainEntry | undefined;
  /**
   * The hash may have changed. Resolve a node by its recorded or current reference. With a
   * `reason`, the instance isn't one this build can use, even when its definition is found
   */
  instance(node: unknown): { entry?: ChainEntry; reason?: ChainNotice };
}

/**
 * How an instance finds its definition, whoever holds the versions (a document read, the page's
 * store): a newer BinEye's is never one this build uses, though its definition is there.
 * `nameOf` gives a chain's name by its id
 */
export function instanceReader(
  reference: ChainRead['reference'],
  nameOf: (id: string) => string | undefined
): ChainRead['instance'] {
  return node => {
    const raw = fields(node);
    const id = typeof raw?.chain === 'string' ? raw.chain : 'Chain';
    const name = nameOf(id) ?? id;
    if (raw && isNewerChainPart(raw)) {
      const ref = refOf(raw);
      const entry = ref && reference(ref);
      return { ...(entry ? { entry } : {}), reason: notice('newerInstance', name) };
    }
    const parsed = ChainNodeSchema.safeParse(node);
    if (!parsed.success)
      return { reason: notice('schema', name, { detail: issueText(parsed.error.issues) }) };
    const entry = reference(parsed.data);
    if (!entry)
      return { reason: notice('missing', name, { nested: name, hash: parsed.data.hash }) };
    return 'reason' in entry ? { entry, reason: entry.reason } : { entry };
  };
}

/** Validate each version independently. Rehash accepted dependencies before their callers. */
export function readChains(
  rawEntries: readonly unknown[],
  options: ChainReadOptions = {}
): ChainRead {
  const byKey = new Map<string, number>();
  const names = new Map<string, string>();
  const locals = rawEntries.map((raw, index) => {
    const key = entryKey(raw);
    if (key !== undefined && !byKey.has(key)) byKey.set(key, index);
    const id = fields(raw)?.id;
    if (typeof id === 'string' && !names.has(id)) names.set(id, chainName(raw));
    return localChain(raw, options);
  });
  const resolved = new Map<number, Resolved>();
  function resolve(
    index: number,
    root: string,
    trail: ReadonlySet<string>,
    via?: string
  ): Resolved | ChainNotice {
    const validated = locals[index];
    if ('key' in validated) return validated;
    const local = validated.definition;
    if (trail.has(local.id)) return notice('cycle', root, { nested: via ?? local.card.name });
    if (trail.size >= CHAIN_MAX_DEPTH) return notice('depth', root);
    const cached = resolved.get(index);
    if (
      cached &&
      trail.size + cached.depth <= CHAIN_MAX_DEPTH &&
      ![...trail].some(id => cached.ids.has(id))
    )
      return cached;

    let depth = 1;
    const ids = new Set([local.id]);
    const path = new Set([...trail, local.id]);
    const nodes: ChainDoc['sheet']['nodes'] = [];
    for (const node of local.sheet.nodes) {
      // A newer BinEye's instance is kept whole: its hash too, whatever its definition's is now
      const ref = isNewerChainPart(node) ? undefined : refOf(node);
      if (!ref) {
        nodes.push(node);
        continue;
      }
      const nested = byKey.get(refKey(ref));
      if (nested === undefined)
        return notice('missing', root, {
          nested: names.get(ref.chain) ?? ref.chain,
          hash: ref.hash,
        });
      if ('key' in locals[nested])
        return notice('nested', root, { nested: chainName(rawEntries[nested]) });
      const child = resolve(nested, root, path, via ?? chainName(rawEntries[nested]));
      if ('key' in child) return child;
      depth = Math.max(depth, 1 + child.depth);
      for (const id of child.ids) ids.add(id);
      nodes.push(
        child.definition.hash === ref.hash ? node : { ...node, hash: child.definition.hash }
      );
    }
    const definition = { ...local, sheet: { ...local.sheet, nodes } };
    const hash = hashChain(definition);
    const version = {
      ...definition,
      hash,
      ...(hash !== local.hash ? { editedOutside: true } : {}),
      history:
        hash === local.hash
          ? local.history.slice(0, CHAIN_HISTORY_LIMIT)
          : chainHistory(local.hash, local.history),
    };
    const result = { definition: version, ids, depth, repaired: hash !== local.hash };
    resolved.set(index, result);
    return result;
  }

  const entries: ChainEntry[] = rawEntries.map((raw, index) => {
    const name = chainName(raw);
    const result = resolve(index, name, new Set());
    if ('key' in result) return { raw, reason: result };
    const { definition } = result;
    // The notice is said by the read that repairs the hash; after a save, the stored flag
    // (`editedOutside`) alone keeps the version's lineage a change outside BinEye
    return {
      raw,
      definition,
      ...(result.repaired ? { changedOutside: notice('outside', name) } : {}),
    };
  });
  const currentKeys = new Map<string, number>();
  entries.forEach((entry, index) => {
    if ('definition' in entry) {
      const key = refKey({ chain: entry.definition.id, hash: entry.definition.hash });
      const existing = currentKeys.get(key);
      if (
        existing === undefined ||
        (entry.changedOutside === undefined && 'changedOutside' in entries[existing])
      )
        currentKeys.set(key, index);
    }
  });
  const reference = (ref: Ref): ChainEntry | undefined => {
    const key = refKey(ref);
    const index = currentKeys.get(key) ?? byKey.get(key);
    return index === undefined ? undefined : entries[index];
  };
  return {
    entries,
    reference,
    instance: instanceReader(reference, id => names.get(id)),
  };
}

// App saves copy a manifest's fields, so read diagnostics travel with the chain array.
const chainReads = new WeakMap<readonly unknown[], ChainRead>();

export function chainsOf(entries: readonly unknown[] | undefined): ChainRead {
  return (entries && chainReads.get(entries)) ?? readChains(entries ?? []);
}

/** The definitions a document holds that this build can read */
export const definitionsOf = ({ chains }: Pick<ManifestDoc, 'chains'>): ChainDoc[] =>
  definitionsIn(chainsOf(chains));

export const definitionsIn = ({ entries }: ChainRead): ChainDoc[] =>
  entries.flatMap(entry => ('definition' in entry ? [entry.definition] : []));

export function resolveManifestChains(
  manifest: ManifestDoc,
  options: ChainReadOptions = {}
): ManifestDoc {
  if (!manifest.chains) return manifest;
  const cached = chainReads.get(manifest.chains);
  const read = cached ?? readChains(manifest.chains, options);
  const chains = cached
    ? manifest.chains
    : read.entries.map(entry => ('definition' in entry ? entry.definition : entry.raw));
  chainReads.set(chains, read);
  const sheets = manifest.sheets.map(sheet => ({
    ...sheet,
    nodes: sheet.nodes.map(node => {
      if (node.type !== 'chain') return node;
      const { entry, reason } = read.instance(node);
      if (reason || !entry || !('definition' in entry) || entry.definition.hash === node.hash)
        return node;
      return { ...node, hash: entry.definition.hash };
    }),
  }));
  return { ...manifest, chains, sheets };
}

/**
 * Each chain's latest versions, from the bytes: among one id's readable versions, those whose hash
 * is in no other version's `history` of that id. Two that diverged are both latest.
 * `supersededBy`: for a version a later change replaced that the bytes can't tell (an edit records
 * its base, never the steps between), the hash that replaced it. Such a version isn't latest, and
 * it hides its ancestors except the one that replaced it (a revert makes the ancestor latest)
 */
export function latestVersions(
  definitions: readonly ChainDoc[],
  supersededBy: (d: ChainDoc) => string | undefined = () => undefined
): ChainDoc[] {
  return definitions.filter(
    d =>
      supersededBy(d) === undefined &&
      !definitions.some(
        o => o !== d && o.id === d.id && o.history.includes(d.hash) && supersededBy(o) !== d.hash
      )
  );
}

/**
 * What a document keeps of its chain entries, for the write and for what the page holds alike:
 * - every version a sheet names (`refs`), and every version an unreadable entry names;
 * - each chain's latest versions, even when nothing names them;
 * - every version those hold, on any path;
 * - every unreadable entry, as read.
 * A reference to a hash repaired on read keeps the entry as recorded (`recorded`), so another reader
 * can still resolve it; the others are kept as read now (`kept`).
 */
export function keptChainEntries(
  read: ChainRead,
  refs: readonly Ref[],
  supersededBy?: (d: ChainDoc) => string | undefined
): { kept: Set<ChainEntry>; recorded: Set<ChainEntry> } {
  const kept = new Set<ChainEntry>();
  const recorded = new Set<ChainEntry>();
  const queue = [...refs];
  const definitions: ChainDoc[] = [];
  for (const entry of read.entries) {
    if ('reason' in entry) queue.push(...nestedRefs(entry.raw));
    else definitions.push(entry.definition);
  }
  for (const d of latestVersions(definitions, supersededBy))
    queue.push({ chain: d.id, hash: d.hash });
  // The array's iterator reads its length at each step: what's pushed below is walked too
  for (const ref of queue) {
    const entry = read.reference(ref);
    if (!entry || 'reason' in entry) continue;
    // An opaque reference keeps its recorded target so another reader can still resolve it.
    const needsRecorded = ref.hash !== entry.definition.hash;
    const versions = needsRecorded ? recorded : kept;
    if (versions.has(entry)) continue;
    versions.add(entry);
    queue.push(...nestedRefs(needsRecorded ? entry.raw : entry.definition));
  }
  return { kept, recorded };
}

/** Keep reachable versions, each chain's latest, and unreadable entries as read */
export function chainsForWrite(manifest: ManifestDoc): unknown[] | undefined {
  if (!manifest.chains) return undefined;
  const read = chainsOf(manifest.chains);
  const refs = manifest.sheets.flatMap(sheet => sheet.nodes.flatMap(node => refOf(node) ?? []));
  const { kept, recorded } = keptChainEntries(read, refs);
  return read.entries.flatMap(entry => {
    if ('reason' in entry) return [entry.raw];
    return [
      ...(kept.has(entry) ? [entry.definition] : []),
      ...(recorded.has(entry) ? [entry.raw] : []),
    ];
  });
}

/** Used by the manifest reader so broken instances are counted without rejecting their sheets. */
export function chainNodeReason(read: ChainRead, node: NodeDoc): ChainNotice | undefined {
  if (node.type === 'chain') return read.instance(node).reason;
}

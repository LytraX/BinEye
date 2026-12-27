/**
 * Editing a chain's definition inside a document (bitsmixer-chains.md 1.6, 2.1, 2.4): the one step
 * every edit path goes through, from a definition's new body to the versions the document holds.
 *
 * - **What an edit is:** anything that changes the hash. A change of layout only (a node moved, a
 *   reroute, twin sockets, the viewport, a port's name) is stored with the version and makes none.
 * - **History:** an edit records the chain's **base**, never the steps between: the version the
 *   document had when it was opened, or when it last came from a source. Every new version's
 *   history is `[base, ...base.history]`, so however many edits a session makes, the source's hash
 *   stays in it.
 * - **Nesting:** a definition that holds the edited version gets a new version too, its nested
 *   hash changed, with its own base's history. Its instances follow.
 * - **Refusals** (1.4): what a definition may not hold is refused in words, and nothing changes.
 *
 * Pure: the page keeps the result in its store and moves the instances.
 */
import {
  CHAIN_HISTORY_LIMIT,
  isBuiltInChainId,
  isNewerChainPart,
  type ChainDoc,
  type ChainNodeDoc,
} from '../../format/bitsmixer/schema';
import {
  chainHistory,
  chainName,
  chainSourcesNamed,
  entryKey,
  hashChain,
  instanceReader,
  keptChainEntries,
  nestedRefs,
  readChains,
  refKey,
  type ChainEntry,
  type ChainNotice,
  type ChainRead,
  type ChainReadOptions,
} from '../../format/bitsmixer/chains';

export interface ChainRef {
  id: string;
  hash: string;
}

/** One version's key: its chain's id and its hash */
export function versionKey({ id, hash }: ChainRef): string {
  return `${id} ${hash}`;
}

/** The version a chain's edits record as their origin */
export interface ChainBase {
  hash: string;
  history: readonly string[];
}

export interface ChainVersions {
  /** Every readable version the document holds now */
  versions: readonly ChainDoc[];
  /**
   * The base of each version an edit made (by `versionKey`). A version not listed is its own
   * base: it came with the document or from a source
   */
  bases: Readonly<Record<string, ChainBase>>;
  /** Kept versions whose metadata survives pruning while the document is open. */
  remembered?: ReadonlyMap<string, ChainBase>;
}

/** A version that another replaces: every instance at `from` moves to `to` */
export interface ChainMove {
  from: ChainRef;
  to: ChainDoc;
}

/** A wire inside a definition that went with a port of a chain it holds */
export interface DroppedWire {
  /** The definition's version now */
  definition: ChainRef;
  from: { node: string; port: string };
  to: { node: string; port: string };
}

export interface ChainCommit {
  state: ChainVersions;
  /** Wires inside the definitions that hold the edited chain, gone with its removed ports */
  dropped: DroppedWire[];
  /** The edited chain's version now */
  version: ChainDoc;
  /** Every replaced version, the edited one first, then the definitions that hold it */
  moves: ChainMove[];
  /**
   * The version came whole from a source (an update, *Revert*, *Keep both*): its hash and history
   * are the source's, and only the instances the caller names move to it
   */
  taken?: boolean;
}

/** A version's entry without *Keep it here*: what a new version of it starts as */
export function withoutDocumentFlags(version: ChainDoc): ChainDoc {
  if (!('keptHere' in version) && !('editedOutside' in version)) return version;
  const { keptHere: _kept, editedOutside: _outside, ...rest } = version;
  void _kept;
  void _outside;
  return rest as ChainDoc;
}

/** The version a node names, when it's a chain instance */
export function chainRefOf(node: unknown): ChainRef | undefined {
  const n = node as Partial<ChainNodeDoc> | null;
  if (n?.type === 'chain' && typeof n.chain === 'string' && typeof n.hash === 'string')
    return { id: n.chain, hash: n.hash };
}

/**
 * The version a node moves with when its chain is edited. A newer BinEye's instance moves with
 * none: it's kept whole, and the version it names stays in the document for it
 */
export function movingRefOf(node: Record<string, unknown>): ChainRef | undefined {
  return isNewerChainPart(node) ? undefined : chainRefOf(node);
}

export interface EdgeEnds {
  from: { node: string; port: string };
  to: { node: string; port: string };
}

/**
 * Whether a wire goes with a removed port: it ends at a port of `removedOf(node)` on either side
 * (an instance whose version lost ports)
 */
export function portWireGone(
  removedOf: (node: string) => ReadonlySet<string> | undefined
): (e: EdgeEnds) => boolean {
  return e => !!removedOf(e.to.node)?.has(e.to.port) || !!removedOf(e.from.node)?.has(e.from.port);
}

/** Every port an instance of a version has: its inputs, its outputs, its promoted parameters */
export function portIdsOf(version: ChainDoc): Set<string> {
  return new Set([
    ...version.inputs.map(p => p.port),
    ...version.outputs.map(p => p.port),
    ...version.params.map(p => p.id),
  ]);
}

/** The ports an instance has at `before` and doesn't at `after` */
export function removedPorts(before: ChainDoc, after: ChainDoc): Set<string> {
  const now = portIdsOf(after);
  return new Set([...portIdsOf(before)].filter(p => !now.has(p)));
}

/** The base of a version: the one recorded for it, or the version itself */
export function baseOf(state: ChainVersions, version: ChainDoc): ChainBase {
  return state.bases[versionKey(version)] ?? { hash: version.hash, history: version.history };
}

/**
 * One version's new body into the versions: the same version when its hash didn't change (its
 * presentation as edited), else a new version whose history is its base's
 */
function putVersion(
  versions: ChainDoc[],
  bases: Record<string, ChainBase>,
  current: ChainDoc,
  body: ChainDoc,
  remembered: ChainVersions['remembered']
): ChainDoc {
  const hash = hashChain(body);
  const put = (version: ChainDoc) => {
    const at = versions.findIndex(v => versionKey(v) === versionKey(version));
    if (at >= 0) versions[at] = version;
    else versions.push(version);
  };
  if (hash === current.hash) {
    const version = { ...body, id: current.id, hash, history: current.history };
    put(version);
    return version;
  }
  const base = baseOf({ versions, bases }, current);
  const existing = versions.find(v => v.id === current.id && v.hash === hash);
  const kept = remembered?.get(versionKey({ id: current.id, hash }));
  const history =
    existing?.history ??
    kept?.history ??
    (hash === base.hash
      ? base.history.slice(0, CHAIN_HISTORY_LIMIT)
      : chainHistory(base.hash, base.history));
  // *Keep it here* belongs to a version, not to an edit: a new version doesn't carry it from the
  // version edited, and a version made again (an edit back to its content) has it back when it
  // still had it, here or pruned in this session (`remembered`)
  const version: ChainDoc = {
    ...withoutDocumentFlags(body),
    ...((existing?.keptHere ?? !!kept) ? { keptHere: true } : {}),
    ...(existing?.editedOutside ? { editedOutside: true } : {}),
    id: current.id,
    hash,
    history: [...history],
  };
  put(version);
  // Back at the base itself, nothing is recorded: it's the base
  if (hash !== base.hash && !existing) bases[versionKey(version)] = base;
  return version;
}

export interface CommitOptions {
  /**
   * `false`: only this definition gets a new version. The definitions that hold it keep naming the
   * old one, with no move for them: for a caller that rewrites a dependency path itself, one
   * holder at a time (a copy written for the library)
   */
  propagate?: boolean;
  /**
   * `body` is a source's version taken whole (an update, *Revert*, *Keep both*): its hash, its
   * history and its presentation are kept, it becomes its own base, and `uses` (the versions it
   * holds, at the versions it names) come into the document where it hasn't them. Nothing that
   * holds `from` changes: the caller moves the instances it names
   */
  take?: { uses: readonly ChainDoc[] };
}

function takeVersion(
  state: ChainVersions,
  from: ChainRef | null,
  body: ChainDoc,
  uses: readonly ChainDoc[]
): ChainCommit {
  const version = withoutDocumentFlags(body);
  if (hashChain(version) !== version.hash)
    throw new Error(`the version taken isn't its hash ${version.hash}`);
  const versions = [...state.versions];
  const bases = { ...state.bases };
  const key = versionKey(version);
  const at = versions.findIndex(v => versionKey(v) === key);
  if (at >= 0) versions[at] = version;
  else versions.push(version);
  // It came from a source: it's its own base, and later edits record it
  delete bases[key];
  for (const u of uses)
    if (!versions.some(v => versionKey(v) === versionKey(u)))
      versions.push(withoutDocumentFlags(u));
  return {
    state: { versions, bases },
    version,
    moves: from ? [{ from: { id: from.id, hash: from.hash }, to: version }] : [],
    dropped: [],
    taken: true,
  };
}

/**
 * A definition's new body committed: its version replaced, as a new version when the hash changed,
 * then every definition that names a replaced version, rebuilt from its newest version until none
 * names an old one. A chain held both directly and through another ends on the final versions of
 * both. A version made and replaced again within the commit goes, and each version of the document
 * before the commit has one move, to its final version. `body` is the whole definition as edited;
 * its `hash` and `history` are ignored.
 */
export function commitDefinition(
  state: ChainVersions,
  from: ChainRef | null,
  body: ChainDoc,
  options: CommitOptions = {}
): ChainCommit {
  if (options.take) return takeVersion(state, from, body, options.take.uses);
  // A new chain (Collapse): its first version, its own base, its history empty
  if (!from) {
    const version: ChainDoc = { ...body, hash: hashChain(body), history: [] };
    if (state.versions.some(v => v.id === version.id))
      throw new Error(`chain ${version.id} is in the document already`);
    return {
      state: { versions: [...state.versions, version], bases: { ...state.bases } },
      version,
      moves: [],
      dropped: [],
    };
  }
  const current = state.versions.find(v => versionKey(v) === versionKey(from));
  if (!current) throw new Error(`no version ${versionKey(from)} in the document`);
  const versions = [...state.versions];
  const bases = { ...state.bases };
  const edited = putVersion(versions, bases, current, body, state.remembered);
  const start = { id: from.id, hash: from.hash };
  if (edited.hash === current.hash || options.propagate === false)
    return {
      state: { versions, bases },
      version: edited,
      moves: [{ from: start, to: edited }],
      dropped: [],
    };

  // Each replaced version by its key: the version that replaces it now, and the ports it lost
  const replaced = new Map<string, { to: ChainDoc; removed: Set<string> }>([
    [versionKey(current), { to: edited, removed: removedPorts(current, edited) }],
  ]);
  // The versions this commit made (a later step may replace one again)
  const made = new Set<string>([versionKey(edited)]);
  const lostWires: { definition: ChainDoc; wire: EdgeEnds }[] = [];
  const namesReplaced = (v: ChainDoc) =>
    v.sheet.nodes.some(n => {
      const r = movingRefOf(n);
      return !!r && replaced.has(versionKey(r));
    });
  // No version holds itself (the format refuses cycles), so each step replaces one version and
  // the loop ends
  for (;;) {
    const holder = versions.find(v => !replaced.has(versionKey(v)) && namesReplaced(v));
    if (!holder) break;
    const removedAt = new Map<string, Set<string>>();
    const nodes = holder.sheet.nodes.map(n => {
      const r = movingRefOf(n);
      const to = r && replaced.get(versionKey(r));
      if (!to) return n;
      removedAt.set(n.id, to.removed);
      // A removed promoted parameter's value and its form both go; an instance without values
      // keeps none
      const own = n as { params?: Record<string, unknown>; forms?: Record<string, unknown> };
      const params = withoutRemoved(own.params, to.removed);
      const forms = withoutRemoved(own.forms, to.removed);
      const { params: _p, forms: _f, ...rest } = own;
      void _p;
      void _f;
      return {
        ...rest,
        hash: to.to.hash,
        ...(params ? { params } : {}),
        ...(forms && Object.keys(forms).length ? { forms } : {}),
      } as typeof n;
    });
    const gone = portWireGone(node => removedAt.get(node));
    const lost = [...holder.sheet.edges, ...(holder.sheet.convertedEdges ?? [])].filter(gone);
    const next = putVersion(
      versions,
      bases,
      holder,
      {
        ...holder,
        sheet: {
          ...holder.sheet,
          nodes,
          edges: holder.sheet.edges.filter(e => !gone(e)),
          ...(holder.sheet.convertedEdges
            ? { convertedEdges: holder.sheet.convertedEdges.filter(e => !gone(e)) }
            : {}),
          ...(holder.sheet.twinSockets
            ? { twinSockets: holder.sheet.twinSockets.filter(e => !gone(e)) }
            : {}),
        },
      },
      state.remembered
    );
    for (const wire of lost) lostWires.push({ definition: next, wire });
    const key = versionKey(holder);
    replaced.set(key, { to: next, removed: removedPorts(holder, next) });
    // What led to the holder now leads to its newest version
    for (const entry of replaced.values()) if (versionKey(entry.to) === key) entry.to = next;
    if (made.has(key)) {
      made.delete(key);
      delete bases[key];
      const at = versions.findIndex(v => versionKey(v) === key);
      if (at >= 0) versions.splice(at, 1);
    }
    made.add(versionKey(next));
  }

  const moves: ChainMove[] = [];
  for (const before of state.versions) {
    const entry = replaced.get(versionKey(before));
    if (entry) moves.push({ from: { id: before.id, hash: before.hash }, to: entry.to });
  }
  // The edited version's move first
  moves.sort(
    (a, b) =>
      Number(versionKey(b.from) === versionKey(start)) -
      Number(versionKey(a.from) === versionKey(start))
  );
  const finalOf = (doc: ChainDoc) => replaced.get(versionKey(doc))?.to ?? doc;
  const dropped: DroppedWire[] = lostWires.map(({ definition, wire }) => {
    const at = finalOf(definition);
    return {
      definition: { id: at.id, hash: at.hash },
      from: { node: wire.from.node, port: wire.from.port },
      to: { node: wire.to.node, port: wire.to.port },
    };
  });
  return {
    state: { versions, bases },
    version: replaced.get(versionKey(current))?.to ?? edited,
    moves,
    dropped,
  };
}

/**
 * An instance's own values without the promoted parameters its new version removed (*Stop showing
 * on the chain*): the inner value stands again
 */
export function withoutRemoved<T extends Record<string, unknown> | undefined>(
  params: T,
  removed: ReadonlySet<string>
): T {
  if (!params || !Object.keys(params).some(k => removed.has(k))) return params;
  return Object.fromEntries(Object.entries(params).filter(([k]) => !removed.has(k))) as T;
}

/** A new user chain id: `ch-` and 32 random hex digits */
export function newChainId(random: (bytes: Uint8Array) => Uint8Array = fill): string {
  const bytes = random(new Uint8Array(16));
  return `ch-${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')}`;
}

function fill(bytes: Uint8Array): Uint8Array {
  return globalThis.crypto.getRandomValues(bytes);
}

/** Give a copy its own name and lineage, keeping its definition and card. */
export function copyChain(
  version: ChainDoc,
  id: string,
  taken: ReadonlySet<string> = new Set()
): ChainDoc {
  const copySuffix = / copy(?: [1-9][0-9]*)?$/i;
  const title = [...version.card.name.replace(copySuffix, '').trimEnd()];
  const used = new Set([...taken, version.card.name].map(name => name.toLowerCase()));
  const candidate = (suffix: string) =>
    title
      .slice(0, 64 - suffix.length)
      .join('')
      .trimEnd() + suffix;
  let n = copySuffix.test(version.card.name) ? 2 : 1;
  let name = candidate(n === 1 ? ' copy' : ' copy 2');
  while (used.has(name.toLowerCase())) name = candidate(` copy ${++n}`);
  return { ...withoutDocumentFlags(version), id, card: { ...version.card, name }, history: [] };
}

/** Port ids are never reused in a chain: the next past every one it has had */
export function nextPortId(definition: ChainDoc, side: 'i' | 'o'): string {
  const used = definition.sheet.nodes.flatMap(n => {
    const port = (n as { type?: string; port?: unknown }).port;
    const type = (n as { type?: string }).type;
    return (type === 'chainInput' || type === 'chainOutput') && typeof port === 'string'
      ? [port]
      : [];
  });
  let last = lastPortOf(definition, side);
  for (const port of used) {
    const m = new RegExp(`^${side}(\\d+)$`).exec(port);
    if (m) last = Math.max(last, Number(m[1]));
  }
  return `${side}${last + 1}`;
}

/**
 * Promoted parameters' ids are never reused either (`p1`, `p2`, …): the next past every one it has
 * had, its counter kept beside the ports' (`lastPorts.p`)
 */
export function nextParamId(definition: ChainDoc): string {
  let last = lastPortOf(definition, 'p');
  for (const p of definition.params) {
    const m = /^p(\d+)$/.exec(p.id);
    if (m) last = Math.max(last, Number(m[1]));
  }
  return `p${last + 1}`;
}

/** The highest port number a chain has given on a side (`lastPorts`, kept as layout) */
export function lastPortOf(definition: ChainDoc, side: 'i' | 'o' | 'p'): number {
  const lastPorts = (definition as { lastPorts?: unknown }).lastPorts as
    | Record<string, unknown>
    | undefined;
  const n = lastPorts?.[side];
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : 0;
}

/** The highest port numbers given so far, past every port of the definition */
export function withLastPorts(definition: ChainDoc, before?: ChainDoc): ChainDoc {
  const highest = (side: 'i' | 'o') =>
    Math.max(
      before ? Number(nextPortId(before, side).slice(1)) - 1 : 0,
      Number(nextPortId(definition, side).slice(1)) - 1
    );
  const i = highest('i');
  const o = highest('o');
  const p = Math.max(
    before ? Number(nextParamId(before).slice(1)) - 1 : 0,
    Number(nextParamId(definition).slice(1)) - 1
  );
  if (i === 0 && o === 0 && p === 0) return definition;
  return { ...definition, lastPorts: { i, o, ...(p ? { p } : {}) } };
}

/** Why an edit is refused, in the page's words */
export interface ChainRefusal {
  key: `tools.bitsmixer.chainEdit.refused.${string}`;
  values: Record<string, string | number>;
}

const REFUSALS: Record<string, string> = {
  file: 'file',
  effect: 'effect',
  cycle: 'cycle',
  depth: 'depth',
  constant: 'constant',
  constants: 'constants',
  inline: 'inline',
  schema: 'schema',
  missing: 'missing',
  nested: 'missing',
  missingSource: 'schema',
  newerVersion: 'schema',
};

function refusalOf(notice: ChainNotice): ChainRefusal {
  const code = notice.key.slice(notice.key.lastIndexOf('.') + 1);
  return {
    key: `tools.bitsmixer.chainEdit.refused.${REFUSALS[code] ?? 'schema'}`,
    values: notice.values,
  };
}

/**
 * Whether a definition's new body may be committed (1.4): no File node, no effect, no constant
 * past 64 KiB nor 1 MiB together, never itself on any path, at most 16 deep, no wire into a shown
 * parameter's port. `versions` are the
 * document's, which its nested instances name; null when it may.
 */
export function chainRefusal(
  body: ChainDoc,
  versions: readonly ChainDoc[],
  {
    titleOf,
    ...options
  }: ChainReadOptions & {
    /** What a node of the body is called, for a refusal that is about one */
    titleOf?: (node: string) => string | undefined;
  } = {}
): ChainRefusal | null {
  const candidate = { ...body, hash: hashChain(body) };
  const others = versionsInside(
    candidate,
    versions.filter(v => versionKey(v) !== versionKey(candidate))
  );
  // A nested instance of the chain itself, at any version, before the reader looks for that
  // version among the document's
  for (const node of candidate.sheet.nodes) {
    const ref = chainRefOf(node);
    if (ref?.id === candidate.id)
      return refusalOf({
        key: 'tools.bitsmixer.document.chain.cycle',
        values: { name: candidate.card.name, nested: candidate.card.name },
      });
  }
  // A shown parameter takes the instance's value: nothing inside may wire its port
  const wired = [...candidate.sheet.edges, ...(candidate.sheet.convertedEdges ?? [])];
  for (const p of candidate.params)
    for (const t of p.targets)
      if (wired.some(e => e.to.node === t.node && e.to.port === t.param))
        return {
          key: 'tools.bitsmixer.chainEdit.refused.promotedWired',
          values: { param: p.name },
        };
  const read = readChains([...others, candidate], options);
  const entry = read.entries[read.entries.length - 1];
  if (!('reason' in entry)) return null;
  const refusal = refusalOf(entry.reason);
  const { label } = refusal.values;
  const holder = typeof label === 'string' ? constantHolder(candidate, label) : undefined;
  const title = holder === undefined ? undefined : titleOf?.(holder);
  return title === undefined
    ? refusal
    : { ...refusal, values: { ...refusal.values, label: title } };
}

/** The versions of every chain that a body holds, at any depth: a check of it needs no others */
function versionsInside(body: ChainDoc, versions: readonly ChainDoc[]): ChainDoc[] {
  const ids = new Set<string>();
  const left = [body];
  for (let one = left.pop(); one; one = left.pop())
    for (const { chain } of nestedRefs(one)) {
      if (ids.has(chain)) continue;
      ids.add(chain);
      left.push(...versions.filter(({ id }) => id === chain));
    }
  return versions.filter(({ id }) => ids.has(id));
}

/** The node that has the constant a notice names: by a port and its field, a source, or a number */
function constantHolder({ inputs, sheet: { nodes } }: ChainDoc, label: string) {
  return (
    inputs.find(({ port }) => label.startsWith(`${port} `))?.node ??
    chainSourcesNamed(nodes).find(({ source }) => source === label)?.node ??
    nodes.find(({ id }) => id === label)?.id
  );
}

/**
 * Whether a commit may stand: every version it made reads as the format reads it (nesting past 16
 * through any holder refused too), and no built-in chain's version changed. Null when it may
 */
export function commitRefusal(
  commit: ChainCommit,
  unreadable: readonly unknown[] = [],
  options: ChainReadOptions = {},
  shipped: ReadonlyMap<string, ChainRef> = new Map()
): ChainRefusal | null {
  // A built-in version can only take the version shipped under that id.
  for (const move of commit.moves)
    if (
      isBuiltInChainId(move.to.id) &&
      (commit.taken
        ? shipped.get(move.to.id)?.hash !== move.to.hash
        : move.to.id !== move.from.id || move.to.hash !== move.from.hash)
    )
      return {
        key: 'tools.bitsmixer.chainEdit.refused.builtIn',
        values: { name: move.to.card.name },
      };
  const read = readChains([...commit.state.versions, ...unreadable], options);
  for (const move of commit.moves) {
    if (move.to.hash === move.from.hash) continue;
    const at = commit.state.versions.findIndex(v => versionKey(v) === versionKey(move.to));
    const entry = read.entries[at];
    if (entry && 'reason' in entry) return refusalOf(entry.reason);
  }
  return null;
}

/** An unreadable entry, as the reader would give it: kept, named, never computed */
const UNREADABLE: ChainNotice = { key: 'tools.bitsmixer.document.chain.schema', values: {} };

/**
 * The document's versions as the format's reader gives them, without reading them again: what
 * the projection resolves nested instances with. Unreadable entries come as read
 */
export function chainReadOf(
  versions: readonly ChainDoc[],
  unreadable: readonly unknown[] = []
): ChainRead {
  const entries: ChainEntry[] = [
    ...versions.map(definition => ({ raw: definition, definition })),
    ...unreadable.map(raw => ({ raw, reason: UNREADABLE })),
  ];
  const byKey = new Map<string, ChainEntry>();
  const names = new Map<string, string>();
  for (const e of entries) {
    const key = entryKey(e.raw);
    if (key !== undefined && !byKey.has(key)) byKey.set(key, e);
    const { id } = (e.raw ?? {}) as { id?: unknown };
    if (typeof id === 'string' && !names.has(id)) names.set(id, chainName(e.raw));
  }
  const reference: ChainRead['reference'] = ref => byKey.get(refKey(ref));
  return { entries, reference, instance: instanceReader(reference, id => names.get(id)) };
}

/**
 * The versions a document keeps (the format's `keptChainEntries`): what `roots` name (every
 * instance of every sheet), what unreadable entries name, each chain's latest versions, what those
 * hold, and `keep` (the versions shown now). `superseded` (by `versionKey`): versions a change
 * of this session replaced, never latest though no history names them, each with the hash that
 * replaced it
 */
export function keptVersions(
  versions: readonly ChainDoc[],
  unreadable: readonly unknown[],
  roots: Iterable<ChainRef>,
  keep: Iterable<ChainRef> = [],
  superseded: ReadonlyMap<string, string> = new Map()
): ChainDoc[] {
  const read = chainReadOf(versions, unreadable);
  const refs = [...roots, ...keep].map(r => ({ chain: r.id, hash: r.hash }));
  const { kept, recorded } = keptChainEntries(read, refs, d => superseded.get(versionKey(d)));
  return read.entries.flatMap(e =>
    'definition' in e && (kept.has(e) || recorded.has(e)) ? [e.definition] : []
  );
}

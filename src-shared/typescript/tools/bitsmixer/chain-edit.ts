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
  ChainNodeSchema,
  type ChainDoc,
  type ChainNodeDoc,
} from '../../format/bitsmixer/schema';
import {
  chainHistory,
  hashChain,
  readChains,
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
}

function refOfNode(node: unknown): ChainRef | undefined {
  const n = node as Partial<ChainNodeDoc> | null;
  if (n?.type === 'chain' && typeof n.chain === 'string' && typeof n.hash === 'string')
    return { id: n.chain, hash: n.hash };
}

interface EdgeEnds {
  from: { node: string; port: string };
  to: { node: string; port: string };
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

function holds(definition: ChainDoc, ref: ChainRef): boolean {
  return definition.sheet.nodes.some(n => {
    const r = refOfNode(n);
    return r?.id === ref.id && r.hash === ref.hash;
  });
}

/** The base of a version: the one recorded for it, or the version itself */
export function baseOf(state: ChainVersions, version: ChainDoc): ChainBase {
  return state.bases[versionKey(version)] ?? { hash: version.hash, history: version.history };
}

/**
 * A definition's new body committed: its version replaced, as a new version when the hash changed,
 * and every definition that holds it after it. `body` is the whole definition as edited; its
 * `hash` and `history` are ignored.
 */
export function commitDefinition(
  state: ChainVersions,
  from: ChainRef,
  body: ChainDoc
): ChainCommit {
  const current = state.versions.find(v => versionKey(v) === versionKey(from));
  if (!current) throw new Error(`no version ${versionKey(from)} in the document`);
  const ref = { id: from.id, hash: from.hash };
  const hash = hashChain(body);
  const versions = [...state.versions];
  const bases = { ...state.bases };
  const put = (version: ChainDoc) => {
    const at = versions.findIndex(v => versionKey(v) === versionKey(version));
    if (at >= 0) versions[at] = version;
    else versions.push(version);
  };

  if (hash === current.hash) {
    // Layout only: the same version, its presentation as edited
    const version = { ...body, id: current.id, hash, history: current.history };
    put(version);
    return {
      state: { versions, bases },
      version,
      moves: [{ from: ref, to: version }],
      dropped: [],
    };
  }

  const base = baseOf(state, current);
  const existing = versions.find(v => v.id === current.id && v.hash === hash);
  const history =
    existing?.history ??
    (hash === base.hash
      ? base.history.slice(0, CHAIN_HISTORY_LIMIT)
      : chainHistory(base.hash, base.history));
  const version: ChainDoc = { ...body, id: current.id, hash, history: [...history] };
  put(version);
  // Back at the base itself, nothing is recorded: it's the base
  if (hash !== base.hash && !existing) bases[versionKey(version)] = base;

  let next: ChainVersions = { versions, bases };
  const moves: ChainMove[] = [{ from: ref, to: version }];
  const dropped: DroppedWire[] = [];
  const removed = removedPorts(current, version);
  // The definitions that hold the edited version: each a new version naming the new hash, its
  // wires on a removed port gone
  for (const outer of next.versions.filter(v => holds(v, from))) {
    if (!next.versions.some(v => versionKey(v) === versionKey(outer))) continue;
    const instances = new Set(
      outer.sheet.nodes.flatMap(n => {
        const r = refOfNode(n);
        return r?.id === from.id && r.hash === from.hash ? [n.id] : [];
      })
    );
    const gone = (e: EdgeEnds) =>
      (instances.has(e.to.node) && removed.has(e.to.port)) ||
      (instances.has(e.from.node) && removed.has(e.from.port));
    const lost = [...outer.sheet.edges, ...(outer.sheet.convertedEdges ?? [])].filter(gone);
    const nested = commitDefinition(next, outer, {
      ...outer,
      sheet: {
        ...outer.sheet,
        nodes: outer.sheet.nodes.map(n => (instances.has(n.id) ? { ...n, hash } : n)),
        edges: outer.sheet.edges.filter(e => !gone(e)),
        ...(outer.sheet.convertedEdges
          ? { convertedEdges: outer.sheet.convertedEdges.filter(e => !gone(e)) }
          : {}),
        ...(outer.sheet.twinSockets
          ? { twinSockets: outer.sheet.twinSockets.filter(e => !gone(e)) }
          : {}),
      },
    });
    next = nested.state;
    moves.push(...nested.moves);
    const outerNow = nested.version;
    for (const e of lost)
      dropped.push({
        definition: { id: outerNow.id, hash: outerNow.hash },
        from: { node: e.from.node, port: e.from.port },
        to: { node: e.to.node, port: e.to.port },
      });
    dropped.push(...nested.dropped);
  }
  return { state: next, version, moves, dropped };
}

/** A new user chain id: `ch-` and 32 random hex digits */
export function newChainId(random: (bytes: Uint8Array) => Uint8Array = fill): string {
  const bytes = random(new Uint8Array(16));
  return `ch-${Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')}`;
}

function fill(bytes: Uint8Array): Uint8Array {
  return globalThis.crypto.getRandomValues(bytes);
}

/**
 * *Use a copy here*: the chain under a new id, its name with " (copy)", its history the copied
 * version's hash and then that version's history. Its hash is the same: an id isn't hashed
 */
export function copyChain(version: ChainDoc, id: string, suffix = ' (copy)'): ChainDoc {
  const chars = [...version.card.name];
  const room = 64 - [...suffix].length;
  const name = (chars.length > room ? chars.slice(0, room).join('') : version.card.name) + suffix;
  const card = { ...version.card, name };
  // A built-in chain's category gives its colour; the copy keeps the category, its colour too
  return {
    ...version,
    id,
    card,
    history: chainHistory(version.hash, version.history),
  };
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

/** The highest port number a chain has given on a side (`lastPorts`, kept as layout) */
export function lastPortOf(definition: ChainDoc, side: 'i' | 'o'): number {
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
  if (i === 0 && o === 0) return definition;
  return { ...definition, lastPorts: { i, o } };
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
 * past 64 KiB nor 1 MiB together, never itself on any path, at most 16 deep. `versions` are the
 * document's, which its nested instances name; null when it may.
 */
export function chainRefusal(
  body: ChainDoc,
  versions: readonly ChainDoc[],
  options: ChainReadOptions = {}
): ChainRefusal | null {
  const candidate = { ...body, hash: hashChain(body) };
  const others = versions.filter(v => versionKey(v) !== versionKey(candidate));
  // A nested instance of the chain itself, at any version, before the reader looks for that
  // version among the document's
  for (const node of candidate.sheet.nodes) {
    const ref = refOfNode(node);
    if (ref?.id === candidate.id)
      return refusalOf({
        key: 'tools.bitsmixer.document.chain.cycle',
        values: { name: candidate.card.name, nested: candidate.card.name },
      });
  }
  const read = readChains([...others, candidate], options);
  const entry = read.entries[read.entries.length - 1];
  if ('reason' in entry) return refusalOf(entry.reason);
  return null;
}

/**
 * The document's versions as the format's reader gives them, without reading them again: what
 * the projection resolves nested instances with
 */
export function chainReadOf(versions: readonly ChainDoc[]): ChainRead {
  const entries: ChainEntry[] = versions.map(definition => ({ raw: definition, definition }));
  const byKey = new Map(entries.map(e => ['definition' in e ? versionKey(e.definition) : '', e]));
  const reference = (ref: { chain: string; hash: string }) =>
    byKey.get(versionKey({ id: ref.chain, hash: ref.hash }));
  return {
    entries,
    reference,
    instance(node) {
      const parsed = ChainNodeSchema.safeParse(node);
      if (!parsed.success) return {};
      const entry = reference(parsed.data);
      return entry ? { entry } : {};
    },
  };
}

/** The versions nothing names (no instance on `roots`, nor in a version that's named) */
export function unusedVersions(
  versions: readonly ChainDoc[],
  roots: Iterable<ChainRef>,
  keep: Iterable<ChainRef> = []
): ChainDoc[] {
  const byKey = new Map(versions.map(v => [versionKey(v), v]));
  const used = new Set<string>();
  const queue = [...roots, ...keep];
  while (queue.length) {
    const ref = queue.pop() as ChainRef;
    const key = versionKey(ref);
    if (used.has(key)) continue;
    used.add(key);
    const version = byKey.get(key);
    if (!version) continue;
    for (const n of version.sheet.nodes) {
      const r = refOfNode(n);
      if (r) queue.push(r);
    }
  }
  return versions.filter(v => !used.has(versionKey(v)));
}

import { opSpecs } from 'virtual:bitsmixer-ops';
import { parseManifest, type ManifestReadError } from '../format/bitsmixer';
import {
  isEmbedded,
  isKnownSourceDoc,
  type LinkedFileDoc,
  type SourceDoc,
} from '../format/bitsmixer/schema';
import type { BmChain, BmGraph, BmInputValue, BmNodeStatus } from '../tools/bitsmixer/client/types';
import { encodingOf, loadEncoding } from '../tools/bitsmixer/encodings/encodings';
import {
  Approvals,
  candidates,
  classify,
  normcase,
  resolveLink,
  type LinkRefInput,
} from '../tools/bitsmixer/links/rules';
import {
  sourceName,
  unreadDataReason,
  unreadSourceLine,
  type UnreadSource,
} from '../tools/bitsmixer/links/unread-source';
import { embeddedValue } from '../tools/bitsmixer/projection/embedded-data';
import { graphProjection } from '../tools/bitsmixer/projection/graph';
import { pinNodeId, recordJsonId } from '../tools/bitsmixer/projection/hidden-ids';
import { inlineBytes } from '../tools/bitsmixer/projection/inline-data';
import { givenName } from '../tools/bitsmixer/projection/node-names';
import { portRules } from '../tools/bitsmixer/projection/ports';
import { manifestReader, type ReadSheet } from '../tools/bitsmixer/projection/read-manifest';
import { MONITOR_IN, type BmUiNode } from '../tools/bitsmixer/projection/sheet';
import { QUERY_OP } from '../tools/bitsmixer/record/record-facts';
import { bytesToHex } from '../utils/hex';
import { NeedsPage, readValue, settleValue, ValueError } from './engine-value';
import { documentNode, EngineRefusal, engineCommand, nodeFields, runError } from './host';
import {
  DocumentError,
  type NamedNode,
  type NotRun,
  type RunError,
  type RunOutput,
  type StoppedAt,
} from './output';

const SPECS = new Map(opSpecs.map(spec => [spec.id, spec]));
const specOf = (id: string) => SPECS.get(id);

const { fromManifest } = manifestReader(specOf);
const { projectGraph, wireSource, wireType } = graphProjection(specOf);
const { missingInput, passingPair } = portRules(specOf);

const TEXTS = 'tools.bitsmixer.document';
const SOURCE_TEXTS = 'tools.bitsmixer.sources';
/** The document's container in the engine */
const DOC = 'document';

/** A view with no wire, and one whose wire brings nothing */
const NOT_WIRED = 'tools.bitsmixer.sidebar.noInput';
const NO_INPUT = 'tools.bitsmixer.strip.noInput';
/** A value that waits for another that never comes */
const NEVER_READY = 'cli.output.neverReady';

/** The monitors that show the value wired into them: the others make theirs in the page */
const SHOWS_INPUT: ReadonlySet<BmUiNode['kind']> = new Set([
  'monitor.hex',
  'monitor.text',
  'monitor.tree',
  'monitor.image',
  'monitor.save',
]);

function openManifest(file: string): { manifest: string; entries: Set<string> } {
  try {
    const reply = engineCommand({ cmd: 'docOpen', doc: DOC, file });
    const entries = (reply.entries ?? []) as { name: string }[];
    return { manifest: String(reply.manifest), entries: new Set(entries.map(e => e.name)) };
  } catch (error) {
    if (error instanceof EngineRefusal && error.error.code === 'document')
      throw new DocumentError({ key: `${TEXTS}.container.${String(error.error.reason)}` });
    throw error;
  }
}

/** The key and values of the sentence the app shows */
function manifestError(error: ManifestReadError): RunError {
  const key = `${TEXTS}.errors.${error.code}`;
  if (error.code === 'newerVersion') return { key, values: { version: String(error.version) } };
  return error.code === 'invalidValue' ? { key, values: { where: error.where } } : { key };
}

/** Why a source has no value, in the app's words */
function unreadError(source: UnreadSource): RunError {
  const { key, values } = unreadSourceLine(source);
  const said = Object.entries(values).flatMap(([name, value]) =>
    value === '' ? [] : [[name, String(value)]]
  );
  return {
    key: `${SOURCE_TEXTS}.${key}`,
    ...(said.length ? { values: Object.fromEntries(said) as Record<string, string> } : {}),
  };
}

/**
 * The paths a link names, approved: whoever ran the program chose the document. A file of the same
 * name beside the document isn't one, so it's never taken by itself, as in the app
 */
function namedPaths(link: LinkRefInput, document: string): Approvals {
  const { platform } = bineyeHost;
  const approvals = new Approvals();
  const local = (path: string) => {
    const found = classify(path, platform, remoteDrive);
    if (found.kind !== 'local') return null;
    approvals.add(DOC, [normcase(found.path, platform)]);
    return found.path;
  };
  for (const { path, tag } of candidates(link, document, platform).list) {
    const named = tag === 'name' ? null : local(path);
    const real = named && bineyeHost.realPath(named);
    if (real) local(real);
  }
  return approvals;
}

const remoteDrive = (letter: string) => bineyeHost.remoteDrive(letter);

async function linkedValue(ref: LinkedFileDoc, document: string): Promise<BmInputValue | RunError> {
  const { relative, absolute, platform } = ref.path ?? {};
  const link: LinkRefInput = {
    name: ref.name,
    path: {
      relative: relative ?? undefined,
      absolute: absolute ?? undefined,
      platform: platform ?? undefined,
    },
  };
  const found = await resolveLink<string>(
    link,
    document,
    {
      platform: bineyeHost.platform,
      owner: DOC,
      approvals: namedPaths(link, document),
      networkAllowed: new Set(),
      trusted: true,
      remoteDrive,
    },
    {
      realPath: path => Promise.resolve(bineyeHost.realPath(path)),
      open: real => {
        const opened = bineyeHost.openFile(real);
        return Promise.resolve(
          'file' in opened
            ? { ok: true, file: opened.file }
            : { ok: false, why: opened.error, reason: opened.error }
        );
      },
    }
  );
  switch (found.state) {
    case 'ready':
      return { file: found.file };
    case 'awaiting-approval':
      // Opening a network path signs in to its server: the app asks first, and here nobody can
      return { key: 'cli.source.network', values: { name: sourceName(ref), path: found.path } };
    case 'missing':
      return unreadError({ ref, state: found.state });
    case 'blocked':
    case 'unsupported-here':
      return unreadError({ ref, state: found.state, why: found.why, path: found.path });
  }
}

/** A source's value for the engine, or why it has none */
async function sourceValue(
  ref: SourceDoc,
  document: string,
  entries: ReadonlySet<string>
): Promise<BmInputValue | RunError> {
  if (!isKnownSourceDoc(ref)) return unreadError({ ref, state: 'unsupported-here', why: 'newer' });
  if (isEmbedded(ref))
    return entries.has(ref.entry)
      ? embeddedValue(ref, DOC)
      : unreadError({ ref, state: 'entryMissing' });
  if (ref.kind === 'data') {
    if (ref.form === 'text' && encodingOf(ref.encoding)) await loadEncoding(ref.encoding);
    const bytes = inlineBytes(ref);
    return bytes
      ? { hex: bytesToHex(bytes) }
      : unreadError({ ref, state: 'unsupported-here', why: unreadDataReason(ref) });
  }
  return linkedValue(ref, document);
}

/** The document's sources: the values of those that have one, and why the others have none */
interface Sources {
  values: ReadonlyMap<string, BmInputValue>;
  unread: ReadonlyMap<string, RunError>;
}

type GraphNode = BmChain['nodes'][string];

/** What a sheet's values are made from: its nodes and wires, as the app and the engine have them */
interface SheetGraph {
  sheet: ReadSheet;
  graph: BmGraph;
}

/** A node and those it gets its value from, nearest first; a chain's inner ones by their paths */
function* nodesBefore(
  { sheet, graph }: SheetGraph,
  start: string
): Generator<[path: string, node: GraphNode]> {
  const waiting = [start];
  for (const id of waiting) {
    const node = graph.nodes[id];
    if (node) yield* withInner(graph, id, node);
    // Bypassed, only the input it passes on counts
    const passed = passingPair(sheet.nodes.find(n => n.id === id))?.from;
    for (const { from, to } of graph.wires ?? []) {
      if (passed === undefined ? !to.startsWith(`${id}.`) : to !== `${id}.${passed}`) continue;
      const before = from.slice(0, from.lastIndexOf('.'));
      if (!waiting.includes(before)) waiting.push(before);
    }
  }
}

function* withInner(
  graph: BmGraph,
  path: string,
  node: GraphNode
): Generator<[path: string, node: GraphNode]> {
  yield [path, node];
  if (node.type !== 'chain' || node.bypass) return;
  for (const [id, inner] of Object.entries(graph.chains?.[node.chain]?.nodes ?? {}))
    yield* withInner(graph, `${path}/${id}`, inner);
}

/** The node whose value a page gives (graph.ts: `pending`), if a node needs one */
function pageNodeBefore(made: SheetGraph, start: string): string | undefined {
  for (const [path, node] of nodesBefore(made, start))
    if (node.type === 'input' && 'pending' in node.value) return documentNode(path.split('/')[0]);
  return undefined;
}

/** Where a limit stopped a value that this node's is made from: it has only what came before */
function limitBefore(made: SheetGraph, start: string): StoppedAt | undefined {
  const paths = [...nodesBefore(made, start)].map(([path]) => path);
  const { nodes } = engineCommand({ cmd: 'status', nodes: paths });
  const states = nodes as Record<string, BmNodeStatus>;
  for (const path of paths) {
    const { cut } = states[path];
    if (cut) return { limit: cut.limit, value: cut.value, ...nodeFields(path) };
  }
  return undefined;
}

/** One sheet in the engine, which holds one at a time, as the app's active one */
class SheetRun implements SheetGraph {
  readonly sheet: ReadSheet;
  private readonly sources: Sources;
  private readonly pins = new Map<string, RunError | null>();
  readonly graph: BmGraph;

  /** Throws an `EngineRefusal` for a sheet the engine doesn't take */
  constructor(sheet: ReadSheet, sources: Sources) {
    this.sheet = sheet;
    this.sources = sources;
    let pinRead = false;
    const graph = this.load(() => (pinRead = true));
    // A Check says of a pin without a value that its row isn't checked: known once the pins ran
    this.graph = pinRead ? this.load((tree, pin) => this.pinError(tree, pin) === null) : graph;
  }

  private load(pinHasValue: (tree: string, pin: string) => boolean): BmGraph {
    const { sheet, sources } = this;
    const valueOf = (id: string | null) => (id === null ? null : (sources.values.get(id) ?? null));
    const graph = {
      ...projectGraph(sheet, valueOf, { pinHasValue }),
      ...(sheet.chains ? { chains: sheet.chains.graph } : {}),
    };
    engineCommand({ cmd: 'load', graph });
    return graph;
  }

  /** Why a Tree view's pin has no value; null for one that has, or that waits for a page */
  private pinError(tree: string, pin: string): RunError | null {
    const node = pinNodeId(tree, pin);
    const known = this.pins.get(node);
    if (known !== undefined) return known;
    let error: RunError | null = null;
    try {
      settleValue({ node, port: 'out' });
    } catch (caught) {
      if (caught instanceof ValueError) ({ error } = caught);
      else if (!(caught instanceof NeedsPage)) throw caught;
    }
    this.pins.set(node, error);
    return error;
  }

  /** The input of a node that has no value (ports.ts, `missingInput`) */
  private missing(node: string): string | null {
    return missingInput(
      this.sheet,
      node,
      new Set(),
      id => id !== null && this.sources.values.has(id),
      (tree, pin) => this.pinError(tree, pin) === null
    );
  }

  /** What gives a node's missing input no value: a source that can't be read, or a pin */
  private missingError(node: string): RunError {
    const none: RunError = { key: NO_INPUT, node };
    const { nodes, edges } = this.sheet;
    const seen = new Set<string>();
    for (let at = node; !seen.has(at); ) {
      seen.add(at);
      const port = this.missing(at);
      const found = nodes.find(n => n.id === at);
      const source = found && 'source' in found && found.source;
      const unread = source ? this.sources.unread.get(source) : undefined;
      if (unread) return { ...unread, node: at };
      const from = edges.find(e => e.to.node === at && e.to.port === port)?.from;
      if (!from) return none;
      if (this.missing(from.node) === null) {
        const tree = nodes.find(n => n.id === from.node)?.kind === 'monitor.tree';
        const cause = tree ? this.pinError(from.node, from.port) : null;
        return cause ? { ...none, cause } : none;
      }
      at = from.node;
    }
    return none;
  }

  /** The value wired into a view, why it has none, or the node it needs a page for */
  valueOf(view: BmUiNode): Partial<RunOutput> | Pick<NotRun, 'needs'> {
    const { sheet, graph } = this;
    const edge = sheet.edges.find(e => e.to.node === view.id && e.to.port === MONITOR_IN);
    if (!edge) return { error: { key: NOT_WIRED, node: view.id } };
    // The engine would read an input with no value as an empty one
    const from = this.missing(view.id) === null ? wireSource(sheet, edge) : null;
    if (!from) return { error: this.missingError(view.id) };
    const type = wireType(sheet, edge);
    const json = recordJsonId(from.node, from.port);
    const start = sheet.nodes.find(node => node.id === from.node);
    try {
      const value = readValue(type, from, {
        json: json in graph.nodes ? { node: json, port: 'out' } : null,
        query: start?.kind === 'op' && start.op === QUERY_OP,
      });
      return { ...value, stoppedAt: limitBefore(this, from.node) };
    } catch (error) {
      if (error instanceof ValueError) return { type, error: error.error };
      if (!(error instanceof NeedsPage)) throw error;
      const needs = pageNodeBefore(this, from.node);
      return needs
        ? { needs }
        : { type, error: { key: NEVER_READY, node: documentNode(from.node) } };
    }
  }
}

/** What a node is, also one this build doesn't know: its names in the document */
function kindOf(node: BmUiNode): string {
  if (node.kind !== 'opaque') return node.kind;
  const { type, monitorType } = node.raw as { type: string; monitorType?: unknown };
  return typeof monitorType === 'string' ? `${type}.${monitorType}` : type;
}

/** Every named monitor's value */
export async function runBitsMixer(
  file: string,
  path: string
): Promise<{ outputs: RunOutput[]; notRun: NotRun[] }> {
  const opened = openManifest(file);
  const parsed = parseManifest(opened.manifest, {
    isEffectOp: op => specOf(op)?.purity === 'effect',
  });
  if (!parsed.success) throw new DocumentError(manifestError(parsed.error));
  const { sheets, sources: refs } = fromManifest(parsed.manifest);
  const values = new Map<string, BmInputValue>();
  const unread = new Map<string, RunError>();
  for (const ref of refs) {
    const value = await sourceValue(ref, path, opened.entries);
    if ('key' in value) unread.set(ref.id, value);
    else values.set(ref.id, value);
  }

  const outputs: RunOutput[] = [];
  const notRun: NotRun[] = [];
  for (const sheet of sheets) {
    const named = sheet.nodes.flatMap(node => {
      const isOutput = node.kind.startsWith('monitor.') || node.kind === 'opaque';
      const name = isOutput ? givenName(node) : undefined;
      if (name === undefined) return [];
      const at: NamedNode = { sheet: sheet.displayName, sheetId: sheet.id, name, id: node.id };
      return [{ node, at }];
    });
    let run: SheetRun | undefined;
    let refused: RunError | undefined;
    if (named.some(({ node }) => SHOWS_INPUT.has(node.kind))) {
      try {
        run = new SheetRun(sheet, { values, unread });
      } catch (error) {
        if (!(error instanceof EngineRefusal)) throw error;
        refused = runError(error.error);
      }
    }
    for (const { node, at } of named) {
      if (!SHOWS_INPUT.has(node.kind)) {
        notRun.push({ ...at, kind: kindOf(node) });
        continue;
      }
      const given = run ? run.valueOf(node) : { error: refused };
      if ('needs' in given) notRun.push({ ...at, kind: node.kind, ...given });
      else outputs.push({ ...at, ...given });
    }
  }
  return { outputs, notRun };
}

/** One sheet of a document in the engine: the values of its views, and why one has none */
import type { BmGraph, BmLiftFacts, BmNodeStatus } from '../../tools/bitsmixer/client/types';
import { lackNotes, type DecodeFacts, type DecodeNote } from '../../tools/bitsmixer/decode-facts';
import { cutLine, repeatLimitLine, type Cut } from '../../tools/bitsmixer/limit-text';
import { damagedHint, skippedHint } from '../../tools/bitsmixer/list-notes';
import { specOf } from '../../tools/bitsmixer/ops';
import { DECODE_IMAGE } from '../../tools/bitsmixer/projection/converters';
import {
  hiddenOwner,
  imageOpId,
  pinNodeId,
  recordJsonId,
} from '../../tools/bitsmixer/projection/hidden-ids';
import type { ReadSheet } from '../../tools/bitsmixer/projection/read-manifest';
import { edgeTo, nodeIn } from '../../tools/bitsmixer/projection/lookup';
import type { CheckGraph } from '../../tools/bitsmixer/projection/check';
import type { ValueFacts } from '../../tools/bitsmixer/projection/ports';
import { isRequestNode } from '../../tools/bitsmixer/projection/request';
import { hasPart, type ReplyValues } from '../../tools/bitsmixer/projection/request-graph';
import { sheetSecrets, type SecretOf } from '../../tools/bitsmixer/projection/secret';
import {
  COUNTS_TYPE,
  MONITOR_IN,
  type BmEdge,
  type BmUiNode,
  type CheckMonitorNode,
  type DiffMonitorNode,
  type EntropyMonitorNode,
  type ReportNode,
} from '../../tools/bitsmixer/projection/sheet';
import { QUERY_OP } from '../../tools/bitsmixer/record/record-facts';
import { documentNode, engineCommand, nodeFields } from '../host';
import type { NotRun, RunError, RunOutput, StoppedAt } from '../output';
import { factsOf, listInfoOf, NeedsPage, readValue, settleValue, ValueError } from './engine-value';
import { CoveredValue, engineWindow, shownSecrets } from './engine-window';
import { nodesBefore, wiresOf, type NodeBefore } from './nodes-before';
import { say } from '../texts';
import { NOT_WIRED } from './texts';
import { noReply, type Sources } from './sources';
import {
  leftOutAt,
  missingInput,
  portsOf,
  projectGraph,
  wireEmpty,
  wireSource,
  wireType,
} from './specs';
import { checkAnswer, diffAnswer, entropyAnswer, notWired } from './views';
import { reportAnswer, type ReportSources } from './report';

/** The views that work out an answer of their own from the values wired into them */
export type AnswerView = CheckMonitorNode | DiffMonitorNode | EntropyMonitorNode | ReportNode;

export const ANSWERS: ReadonlySet<BmUiNode['kind']> = new Set([
  'monitor.check',
  'monitor.diff',
  'monitor.entropy',
  'monitor.report',
]);

/** A view with no wire, and one whose wire brings nothing */
const NO_INPUT = 'tools.bitsmixer.strip.noInput';
/** An output of a run per item that no list can hold: no fault of the node */
export const NO_LIST = 'tools.bitsmixer.list.noList';
const INPUT_MISSING = 'engine.errors.inputMissing';
/** Decode image's outputs */
const ALL_FRAMES = 'all';
const FACTS = 'facts';
const NO_NODE = 'engine.errors.graphUnknownNode';
/** A value that waits for another that never comes */
const NEVER_READY = 'cli.output.neverReady';

/** What the engine has a sheet's secrets by */
export const secretsOn = (sheet: ReadSheet): string[] => [...sheetSecrets(sheet).keys()];

/** The node whose value a page gives (graph.ts: `pending`), if a node needs one */
export function pageNodeBefore(before: NodeBefore[]): string | undefined {
  for (const [path, node] of before)
    if (node.type === 'input' && 'pending' in node.value) return documentNode(path.split('/')[0]);
  return undefined;
}

function limitText(cut: Cut, repeat: BmNodeStatus['repeat']): string {
  return (
    repeatLimitLine(say, cut, repeat) ??
    (repeat?.stop === 'time'
      ? say('tools.bitsmixer.repeat.stop.time', { last: repeat.last ?? 0 })
      : cutLine(say, cut))
  );
}

/** States a node's status keeps: what it says of a limit won't change any more */
const SETTLED: ReadonlySet<BmNodeStatus['state']> = new Set([
  'done',
  'cut',
  'error',
  'cancelled',
  'bypassed',
  'opaque',
]);

function skippedNotes(lift: BmLiftFacts, op: string | undefined): DecodeNote[] {
  const { skipped = 0 } = lift;
  if (!skipped) return [];
  const text = skippedHint(say, { skipped, firstSkipped: 0 }, lift, op);
  return [{ key: 'tools.bitsmixer.list.skippedHint', text }];
}

/** Of a Decode image: the frames that All frames lacks, and what is wrong with the picture */
function decodeNotes(node: string, ports: readonly string[]): DecodeNote[] {
  try {
    const list = ports.includes(ALL_FRAMES) ? listInfoOf({ node, port: ALL_FRAMES }) : null;
    const frames = list?.skipped
      ? [{ key: 'tools.bitsmixer.list.damagedHint', text: damagedHint(say, list) }]
      : [];
    // The facts are of the picture, which All frames doesn't need made
    const isPicture = ports.some(port => port !== ALL_FRAMES);
    return isPicture
      ? [...frames, ...lackNotes(say, factsOf({ node, port: FACTS }) as DecodeFacts)]
      : frames;
  } catch (error) {
    // Its own output says why it has no value
    if (error instanceof ValueError || error instanceof NeedsPage) return [];
    // What is wrong with a picture is said of one that is given
    if (error instanceof CoveredValue) return [];
    throw error;
  }
}

/** A view's value or answer, why it has none, the node it needs a page for, or what covers it */
export type Answered =
  | Partial<RunOutput>
  | Pick<NotRun, 'needs'>
  | { type?: string; secrets: readonly string[] };

type LimitFacts = Pick<BmNodeStatus, 'cut' | 'repeat' | 'lift'>;

/** One sheet in the engine, which holds one at a time, as the app's active one */
export class SheetRun {
  private readonly sheet: ReadSheet;
  private readonly sources: Sources;
  private readonly pins = new Map<string, RunError | null>();
  private readonly graph: BmGraph;
  private readonly checks = new Map<string, CheckGraph>();
  /** The statuses that won't change: a sheet's many outputs don't ask for the same nodes again */
  private readonly settled = new Map<string, BmNodeStatus>();
  /** The sheet's secrets, by what the engine has them by */
  private readonly secrets: readonly string[];

  /** The engine's status of each of these nodes */
  private statusesOf(paths: Iterable<string>): Map<string, BmNodeStatus> {
    const found = new Map<string, BmNodeStatus>();
    const asked: string[] = [];
    for (const path of paths) {
      const known = this.settled.get(path);
      if (known) found.set(path, known);
      else asked.push(path);
    }
    if (!asked.length) return found;
    const { nodes } = engineCommand({ cmd: 'status', nodes: asked });
    for (const [path, status] of Object.entries(nodes as Record<string, BmNodeStatus>)) {
      found.set(path, status);
      if (SETTLED.has(status.state)) this.settled.set(path, status);
    }
    return found;
  }

  /** Throws an `EngineRefusal` for a sheet the engine doesn't take */
  constructor(sheet: ReadSheet, sources: Sources, secretOf: SecretOf) {
    this.sheet = sheet;
    this.sources = sources;
    this.secrets = secretsOn(sheet);
    const valueOf = (id: string | null) => (id === null ? null : (sources.values.get(id) ?? null));
    this.graph = {
      ...projectGraph(sheet, valueOf, { checks: this.checks, secretOf, replyOf: this.replyOf }),
      ...(sheet.chains ? { chains: sheet.chains.graph } : {}),
    };
    engineCommand({ cmd: 'load', graph: this.graph });
  }

  /** Why a Tree view's pin has no value; null for one that has, or that waits for a page */
  private pinError(tree: string, pin: string): RunError | null {
    const node = pinNodeId(tree, pin);
    // The values of an error come only where the secrets are shown
    const key = `${node} ${shownSecrets().length}`;
    const known = this.pins.get(key);
    if (known !== undefined) return known;
    let error: RunError | null = null;
    try {
      settleValue({ node, port: 'out' });
    } catch (caught) {
      if (!(caught instanceof ValueError || caught instanceof NeedsPage)) throw caught;
      if (caught instanceof ValueError) ({ error } = caught);
      // A pin whose path doesn't fit the tree's value: the sheet gives it no node in the engine
      if (error?.key === NO_NODE) error = { key: NO_INPUT, node: tree };
    }
    this.pins.set(key, error);
    return error;
  }

  /** The input of a node, or of a chain's output, that has no value (ports.ts, `missingInput`) */
  private missing(node: string, output?: string): string | null {
    return missingInput(this.sheet, node, this.facts, { output });
  }

  /** What a Request got, from the document: nothing is sent here */
  private readonly replyOf = (request: string): ReplyValues | undefined => {
    const reply = this.replyIn(request);
    return 'key' in reply ? undefined : reply;
  };

  private replyIn(request: string): ReplyValues | RunError {
    const node = nodeIn(this.sheet.nodes, request);
    const source = isRequestNode(node) ? node.source : undefined;
    return (source && this.sources.replies.get(source)) || noReply('none');
  }

  private readonly facts: ValueFacts = {
    source: id => id !== null && this.sources.values.has(id),
    reply: (request, port) => hasPart(this.replyOf(request), port),
    pin: (tree, pin) => this.pinError(tree, pin) === null,
    known: new Map(),
  };

  /**
   * Nodes from which up nothing stopped at a limit: most sheets have none, and a walk up for each of
   * their outputs would grow with the square of a long line of ops
   */
  private readonly unstopped = new Set<string>();

  /** Where a limit stopped a value that this node's is made from: it has only what came before */
  private limitBefore(before: NodeBefore[]): StoppedAt | undefined {
    const statuses = this.statusesOf(before.map(([path]) => path));
    for (const [path] of before) {
      const status = statuses.get(path);
      const { cut, repeat } = (status && this.limitsOf(path, status)) ?? {};
      if (cut)
        return {
          limit: cut.limit,
          value: cut.value,
          text: limitText(cut, repeat),
          ...nodeFields(path),
        };
    }
    return undefined;
  }

  /**
   * What a status says of a node's limits and items. A covered node's has none of it. Where its
   * secrets aren't shown, a Check still says which limit stopped it, and nothing of what was made
   */
  private limitsOf(path: string, status: BmNodeStatus): LimitFacts {
    const [port] = Object.keys(status.covered ?? {});
    const isShown = shownSecrets().length > 0;
    const { state } = status;
    // One that never ran isn't run for this
    const isAsked = state === 'cut' || (state !== 'idle' && (isShown || !SETTLED.has(state)));
    if (port === undefined || !isAsked) return status;
    const { reply } = engineWindow(path, port, 0, 1, { shown: this.secrets });
    const { cut, repeat, lift } = JSON.parse(reply) as LimitFacts;
    return isShown ? { cut, repeat, lift } : { cut };
  }

  /** Whether no node before `start`, or it, stopped at a limit; false also where it can't tell */
  private noLimitBefore(start: string): boolean {
    const { nodes } = this.graph;
    const seen = new Set<string>();
    const stack = [start];
    while (stack.length) {
      const id = stack.pop() as string;
      if (seen.has(id) || this.unstopped.has(id)) continue;
      // A chain's inner nodes are walked by `nodesBefore` alone
      if (nodes[id]?.type === 'chain') return false;
      seen.add(id);
      for (const { from } of wiresOf(this.graph, id)) stack.push(from.node);
    }
    // Only an op stops at a limit; an input never runs, and its status stays idle
    const statuses = this.statusesOf([...seen].filter(id => nodes[id]?.type === 'op'));
    for (const [id, status] of statuses) if (this.limitsOf(id, status).cut) return false;
    // The op just read is often still running though its value is whole: it's asked again next
    // time, the others are known
    for (const id of seen) {
      const state = statuses.get(id)?.state;
      if (state === undefined || SETTLED.has(state)) this.unstopped.add(id);
    }
    return true;
  }

  /** What gives a node's missing input no value: a source that can't be read, or a pin */
  private missingError(node: string): RunError {
    const none: RunError = { key: NO_INPUT, node };
    const { nodes, edges } = this.sheet;
    const seen = new Set<string>();
    // A parameter that waits looks like one with a value typed on it: the error names it
    let waits: RunError | undefined;
    let output: string | undefined;
    for (let at = node; !seen.has(at); ) {
      seen.add(at);
      const port = this.missing(at, output);
      const found = nodeIn(nodes, at);
      const param = found && portsOf(found).find(p => p.param && p.id === port);
      if (param)
        waits = { key: INPUT_MISSING, values: { name: param.label ?? param.id }, node: at };
      const source = found && 'source' in found && found.source;
      const unread = source ? this.sources.unread.get(source) : undefined;
      if (unread) return { ...unread, node: at };
      const from = port === null ? undefined : edgeTo(edges, { node: at, port })?.from;
      if (from && leftOutAt(this.sheet, from)) return { key: NO_LIST, node: from.node };
      if (!from) return waits ? { ...none, cause: waits } : none;
      if (isRequestNode(nodeIn(nodes, from.node))) {
        const reply = this.replyIn(from.node);
        return { ...('key' in reply ? reply : noReply('part')), node: from.node };
      }
      if (this.missing(from.node, from.port) === null) {
        const tree = nodeIn(nodes, from.node)?.kind === 'monitor.tree';
        const cause = tree ? this.pinError(from.node, from.port) : null;
        const known = cause && cause.key !== NO_INPUT ? cause : waits;
        return known ? { ...none, cause: known } : none;
      }
      at = from.node;
      output = from.port;
    }
    return none;
  }

  /**
   * What the nodes that a view's value comes from left out of it, each on the document's node, as
   * the node itself says it. What is inside a chain shows only there, so it isn't said
   */
  lacksOf(view: BmUiNode): (DecodeNote & { node: string })[] {
    const { graph, sheet } = this;
    const starts = sheet.edges
      .filter(({ to }) => to.node === view.id)
      .flatMap(edge => wireSource(sheet, edge) ?? []);
    const before = new Map(starts.flatMap(start => nodesBefore(graph, specOf, start)));
    const asked = [
      ...starts,
      ...[...before.keys()].flatMap(id => wiresOf(graph, id).map(({ from }) => from)),
    ];
    const isRun = ([path, { type }]: NodeBefore) =>
      !path.includes('/') && (type === 'op' || type === 'chain');
    const paths = [...before].filter(isRun).map(([path]) => path);
    const statuses = this.statusesOf(paths);
    return paths.flatMap(path => {
      const node = graph.nodes[path];
      const op = node.type === 'op' ? node.op : undefined;
      const status = statuses.get(path);
      const lift = status && this.limitsOf(path, status).lift;
      const ports = asked.filter(from => from.node === path).map(({ port }) => port);
      const notes = lift
        ? skippedNotes(lift, op)
        : op === DECODE_IMAGE
          ? decodeNotes(path, ports)
          : [];
      return notes.map(note => ({ ...note, node: documentNode(path) ?? path }));
    });
  }

  /** The port whose bytes are all of a view's value: a record's are its JSON, an image's its PNG */
  bytesOf(view: BmUiNode): BmEdge['from'] | null {
    const edge = this.wireOf(view);
    const from = edge && wireSource(this.sheet, edge);
    if (!from) return null;
    const type = wireType(this.sheet, edge);
    if (type === 'image') return { node: imageOpId('png', from.node, from.port), port: 'out' };
    return type === 'record' ? this.jsonOf(from) : from;
  }

  private wireOf(view: BmUiNode): BmEdge | undefined {
    return edgeTo(this.sheet.edges, { node: view.id, port: MONITOR_IN });
  }

  /** Where a record's JSON is, for one that a view of it made */
  private jsonOf({ node, port }: BmEdge['from']): BmEdge['from'] | null {
    const json = recordJsonId(node, port);
    return json in this.graph.nodes ? { node: json, port: 'out' } : null;
  }

  /** The value wired into a view */
  valueOf(view: BmUiNode): Answered {
    const { sheet, graph } = this;
    const edge = this.wireOf(view);
    if (!edge) return { error: { key: NOT_WIRED, node: view.id } };
    // The engine would read an input with no value as an empty one
    const from = this.missing(view.id) === null ? wireSource(sheet, edge) : null;
    if (!from) return { error: this.missingError(view.id) };
    const type = wireType(sheet, edge);
    const start = nodeIn(sheet.nodes, from.node);
    try {
      const value = readValue(type, from, {
        json: this.jsonOf(from),
        query: start?.kind === 'op' && start.op === QUERY_OP,
      });
      return {
        ...value,
        stoppedAt: this.noLimitBefore(from.node)
          ? undefined
          : this.limitBefore(nodesBefore(graph, specOf, from)),
      };
    } catch (error) {
      if (error instanceof CoveredValue) return { type, secrets: error.secrets };
      if (error instanceof ValueError) return { type, error: error.error };
      if (!(error instanceof NeedsPage)) throw error;
      const needs = pageNodeBefore(nodesBefore(graph, specOf, from));
      return needs
        ? { needs }
        : { type, error: { key: NEVER_READY, node: documentNode(from.node) } };
    }
  }

  /** A Check's, a Diff's, an Entropy view's or a Report's answer */
  async answerOf(view: AnswerView, sources: ReportSources): Promise<Answered> {
    const { sheet, graph } = this;
    const wired = sheet.edges.filter(({ to }) => to.node === view.id);
    const unwired = view.kind === 'monitor.report' ? null : notWired(sheet, view);
    if (unwired) return { error: unwired };
    // A Report's slot with nothing in it says so on its page
    if (
      view.kind !== 'monitor.check' &&
      view.kind !== 'monitor.report' &&
      this.missing(view.id) !== null
    )
      return { error: this.missingError(view.id) };
    const froms = wired.flatMap(edge => wireSource(sheet, edge) ?? []);
    try {
      const answer =
        view.kind === 'monitor.check'
          ? await checkAnswer(sheet, view, this.checks.get(view.id), this.secrets)
          : view.kind === 'monitor.diff'
            ? await diffAnswer(sheet, view)
            : view.kind === 'monitor.entropy'
              ? await entropyAnswer(
                  view,
                  wired.some(edge => wireType(sheet, edge) === COUNTS_TYPE) ? froms[0] : null
                )
              : await reportAnswer(sheet, view, sources, edge =>
                  wireEmpty(sheet, edge, this.facts)
                );
      if (answer.error || answer.stoppedAt) return answer;
      // The view's own hidden ops can stop at a limit too
      const own = Object.keys(graph.nodes).filter(id => hiddenOwner(id) === view.id);
      const stopped = this.limitBefore(own.map(id => [id, graph.nodes[id]]));
      if (stopped) return { ...answer, stoppedAt: stopped };
      for (const from of froms) {
        if (this.noLimitBefore(from.node)) continue;
        const stoppedAt = this.limitBefore(nodesBefore(graph, specOf, from));
        if (stoppedAt) return { ...answer, stoppedAt };
      }
      return answer;
    } catch (error) {
      if (error instanceof CoveredValue) return { secrets: error.secrets };
      if (error instanceof ValueError) return { error: error.error };
      if (!(error instanceof NeedsPage)) throw error;
      for (const from of froms) {
        const needs = pageNodeBefore(nodesBefore(graph, specOf, from));
        if (needs) return { needs };
      }
      return { error: { key: NEVER_READY, node: view.id } };
    }
  }
}

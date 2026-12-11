/**
 * BitsMixer's runtime (UI.md, "The runtime"): one per app, started when the tool first mounts.
 *
 * - The sheet's graph goes to the engine through the glue (GraphSync) after every change; another
 *   sheet shown (a tab, an Open) is a `load` of its graph.
 * - The client's status events fill the engine store (`mergeStatus`).
 * - Each node's result strip is one 64 KB window at offset 0 (bitsmixer-nodes.md 4.1), asked
 *   again after every sync (an unchanged node is a cache hit), and when a node whose size was
 *   unknown finishes.
 * - Cancel (4.5) stops a node and every node after it: their requests are cancelled, and nothing
 *   is asked for them until Run (or an edit upstream, which is the same as Run).
 * - The engine restarting is invisible: the client replays the graph, and the requests that ended
 *   with `engine-gone` are asked again. Two restarts in a row with no result between show a
 *   notice (`problem: failing`).
 */
import i18n from 'i18next';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type {
  BmClientEvent,
  BmInputValue,
  BmRequest,
  BmRequestOptions,
} from '@shared/tools/bitsmixer/client/types';
import {
  resetStep,
  setStepCounts,
  stepKey,
  stepOptions,
  steppedInstance,
  useChainStep,
} from '@/bitsmixer/stores/chain-step';
import { useSheetStore, currentSheet, movedPositionsOnly } from '@/bitsmixer/stores/sheet-store';
import { finishTemplateBytes, finishTreeBytes } from '@/bitsmixer/stores/history';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { ReportRuntime } from './report-runtime';
import { reportViewGraphKey } from '@shared/tools/bitsmixer/projection/report-view-options';
import { isKnownSourceDoc } from '@shared/format/bitsmixer/schema';

function linkedPath(source: SourceRuntime): string | undefined {
  const { ref, resolvedPath } = source;
  if (!isKnownSourceDoc(ref) || ref.kind !== 'file' || ref.mode !== 'linked') return undefined;
  const path = resolvedPath ?? ref.path?.absolute ?? undefined;
  return ref.path?.platform === 'windows' ? path?.replace(/\\/g, '/').toLowerCase() : path;
}

/** Multiple links can share a snapshot, even after the node that opened it has been deleted. */
function linkReadFailed(nodeId?: string, stamp?: string): void {
  const node = nodeId && nodeOfEnginePath(nodeId);
  const sourceId = node && node.kind === 'file' ? node.source : undefined;
  if (!stamp && !sourceId) return;
  const store = useSourceStore.getState();
  const links = Object.entries(store.sources).filter(
    ([, { ref }]) => isKnownSourceDoc(ref) && ref.kind === 'file' && ref.mode === 'linked'
  );
  const matches = (id: string, s: SourceRuntime) =>
    stamp ? s.fileStamp === stamp : id === sourceId;
  const paths = new Set(
    links.filter(([id, s]) => s.state === 'ready' && matches(id, s)).map(([, s]) => linkedPath(s))
  );
  for (const [id, s] of links) {
    if (s.state !== 'ready') continue;
    if (stamp && s.fileStamp && s.fileStamp !== stamp) continue;
    const path = linkedPath(s);
    if (matches(id, s) || (path && paths.has(path))) {
      store.patch(id, { state: 'changed', value: null, now: undefined });
    }
  }
}
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { BmEdge, BmSheet } from '@shared/tools/bitsmixer/projection/sheet';
import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import {
  TEMPLATE_OP,
  templatePortId,
  templateRules,
} from '@shared/tools/bitsmixer/projection/template';
import {
  firstOutputPort,
  converterOf,
  missingInput,
  outputTypeOf,
  setBoundaryHasValue,
} from '@/bitsmixer/stores/ports';
import { engineClient, isEngineOffline } from './engine-client';
import { isVSCode } from '@utils/system';
import { editNode, GraphSync } from './graph-sync';
import {
  entropyId,
  entropyItemId,
  treeDetectId,
  templateDetectId,
  textDetectId,
  frequencyId,
  isHiddenNode,
  isPinNode,
  isRecordJsonNode,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import { engineEndOf, projectAlone, projectGraph, wireSource } from './graph-glue';
import {
  chainInputEnd,
  chainInputHasValue,
  engineScope,
  nodeOfEnginePath,
  positionCommitInProgress,
  setWireSource,
  useOpenChain,
  type EngineScope,
} from '@/bitsmixer/stores/open-chain';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { versionViews } from '@/bitsmixer/stores/pin-drafts';
import { projectDefinition } from '@shared/tools/bitsmixer/projection';
import { chainReadOf } from '@shared/tools/bitsmixer/chain-edit';
import { setChainTitleOfDiagnostic, specOf } from './ops';
import { chainDiagnosticTitle } from './chain-path';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import type {
  BmChain,
  BmErrorInfo,
  BmGraph,
  BmNodeStatus,
} from '@shared/tools/bitsmixer/client/types';
import {
  converterId,
  converterReceiver,
  isConverterNode,
} from '@shared/tools/bitsmixer/projection/converters';
import {
  isCheckStripNode,
  ROW_ROLES,
  rowNodeId,
  summaryId,
} from '@shared/tools/bitsmixer/projection/check';
import { isProbeNode, pinNodeId, textItemId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { diffHiddenIds, diffRunIds } from '@shared/tools/bitsmixer/projection/diff';
import { valueKeys, windowValueKey } from './value-keys';
import { errorText } from './ops';
import { reportStartFailure } from '@ui/start-loader/start-status';

/** Which of a Diff monitor's diffs' states its node shows, first first: the one at work */
const DIFF_STATE_ORDER: readonly string[] = [
  'running',
  'error',
  'cancelled',
  'waiting',
  'partial',
  'cut',
  'done',
];

/**
 * A Diff monitor's status: its diffs' (`diffRunIds`, the line diff and the byte diff, one of them
 * gated off in Auto), the one at work first; null when none of them has one
 */
export function diffMonitorStatus(
  monitor: string,
  of: (id: string) => BmNodeStatus | undefined
): BmNodeStatus | null {
  let best: BmNodeStatus | null = null;
  const rank = (s: BmNodeStatus) => {
    const i = DIFF_STATE_ORDER.indexOf(s.state);
    return i < 0 ? DIFF_STATE_ORDER.length : i;
  };
  for (const id of diffRunIds(monitor)) {
    const s = of(id);
    if (s && (!best || rank(s) < rank(best))) best = s;
  }
  return best;
}

/** The graph's nodes the shown sheet's ids name: its own, or inside an instance the version shown's */
export function shownNodes(
  graph: BmGraph,
  scope: Pick<EngineScope, 'prefix' | 'inner'>
): Readonly<Record<string, unknown>> | undefined {
  if (!scope.prefix) return graph.nodes;
  return scope.inner ? graph.chains?.[scope.inner.hash]?.nodes : undefined;
}

/**
 * Forgets the status of each of a Diff's diffs that left the graph (its mode changed, an input
 * unwired mid-run): the node's status is then its remaining diffs' own, and goes when none is
 * left. `nodes` are the graph's nodes under the shown sheet's ids (a definition's, inside an
 * instance)
 */
export function clearGoneDiffs(nodes: Readonly<Record<string, unknown>>): void {
  const store = useEngineStore.getState();
  const gone: string[] = [];
  const remaining: Record<string, BmNodeStatus> = {};
  for (const n of currentSheet().nodes) {
    if (n.kind !== 'monitor.diff') continue;
    const ids = diffRunIds(n.id);
    const left = ids.filter(id => !(id in nodes));
    if (!left.length) continue;
    if (left.length < ids.length && !left.some(id => id in store.status || id in store.cancelled))
      continue;
    gone.push(n.id, ...left);
    const s = diffMonitorStatus(n.id, id => (left.includes(id) ? undefined : store.status[id]));
    if (s) remaining[n.id] = s;
  }
  if (!gone.length) return;
  store.clearStatus(gone);
  if (Object.keys(remaining).length) store.mergeStatus(remaining, store.generation);
}

/**
 * The engine's statuses with each Diff monitor's own added: its run is its hidden diffs' (its
 * node shows the ring, Cancel, an error). A status asked before a diff left the graph can come
 * after it: that diff isn't running any more, so its status is dropped. `shown` are the graph's
 * nodes under the shown sheet's ids, as in `clearGoneDiffs`
 */
export function withDiffStatuses(
  given: Record<string, BmNodeStatus>,
  known: Readonly<Record<string, BmNodeStatus>>,
  shown: Readonly<Record<string, unknown>> | undefined
): Record<string, BmNodeStatus> {
  let nodes = given;
  const gone = (id: string) => !!shown && !(id in shown);
  for (const n of currentSheet().nodes) {
    if (n.kind !== 'monitor.diff' || given[n.id]) continue;
    const ids = diffRunIds(n.id);
    for (const id of ids) {
      if (!given[id] || !gone(id)) continue;
      if (nodes === given) nodes = { ...given };
      delete nodes[id];
    }
    if (!ids.some(id => nodes[id])) continue;
    const s = diffMonitorStatus(n.id, id => nodes[id] ?? (gone(id) ? undefined : known[id]));
    if (!s) continue;
    if (nodes === given) nodes = { ...given };
    nodes[n.id] = s;
  }
  return nodes;
}

/** The window a result strip reads (bitsmixer-nodes.md 4.1) */
export const STRIP_WINDOW = 64 * 1024;
/** How many bytes the strip shows as hex */
export const STRIP_BYTES = 16;
/** How many bytes a result keeps: a `text` value's strip shows its first line from them, and a
 * number value is whole in them, up to 1024 bits (4 bytes of head and 128) */
export const HEAD_BYTES = 132;
/** A strip's priority: below what a monitor shows on screen */
const STRIP_PRIORITY = 1;

/**
 * The nodes after `id` (every kind), by the sheet's wires; a wire's converter comes
 * before the node it feeds. A converter's id starts from the node it feeds
 */
export function downstreamOf(sheet: BmSheet, id: string): string[] {
  const out: string[] = [];
  const start = converterReceiver(id)?.node;
  const seen = new Set([id]);
  const queue = [id];
  if (start) {
    seen.add(start);
    out.push(start);
    queue.push(start);
  }
  while (queue.length) {
    const cur = queue.shift() as string;
    for (const e of sheet.edges) {
      if (e.from.node !== cur) continue;
      const conv = converterId(e.to);
      if (!seen.has(conv) && converterOf(sheet, e)) {
        seen.add(conv);
        out.push(conv);
      }
      if (!seen.has(e.to.node)) {
        seen.add(e.to.node);
        out.push(e.to.node);
        queue.push(e.to.node);
      }
    }
  }
  return out;
}

/**
 * The graph the engine computes for a scope: the tab's, or a definition on its own. Each version
 * with a view of its own (a Text view's item or encoding, a copy's probe, kept by `versionViewKey`)
 * is projected with it, whatever level is shown: the engine computes one definition per version,
 * so the view is the same inside every instance, and leaving a level changes nothing the engine has
 * to compute. With `withViews=false`, the projection omits view choices so a change of what is
 * shown cannot restart cancelled upstream work.
 */
export function scopeGraph(scope: EngineScope, withViews = true): BmGraph {
  if (!withViews)
    return scope.alone
      ? projectAlone(scope.sheet, undefined, {}, false)
      : projectGraph(scope.sheet, undefined, {}, {}, {}, {}, {}, undefined, {});
  const views = versionViews();
  const graph = scope.alone
    ? projectAlone(scope.sheet, undefined, (scope.base && views.get(scope.base.hash)) || {})
    : projectGraph(scope.sheet);
  if (!graph.chains || !views.size) return graph;
  const chains = useChainsStore.getState();
  let read: ReturnType<typeof chainReadOf> | null = null;
  let projected: BmGraph['chains'] | null = null;
  for (const [hash, view] of views) {
    if (!graph.chains[hash]) continue;
    const version = chains.versions.find(v => v.hash === hash);
    if (!version) continue;
    read ??= chainReadOf(chains.versions, chains.unreadable);
    projected ??= { ...graph.chains };
    projected[hash] = projectDefinition(version, read, specOf, view);
  }
  return projected ? { ...graph, chains: projected } : graph;
}

/**
 * A graph with the probes added: other graphs computed beside the sheet's (a chain version's checks,
 * run without drawing it), their ids never a sheet's, their definitions added to the graph's
 */
/**
 * The results a sheet edit keeps: its nodes', and the hidden ops each node owns while it is there
 * (a pin's, a monitor's, a wire's converter, a record's JSON); the rest go, as node ids repeat
 * between sheets
 */
export function keptResults(
  nodes: ReturnType<typeof currentSheet>['nodes'],
  resultIds: Iterable<string>
): Set<string> {
  // A pin's hidden op keeps its result while its pin is there
  const kept = new Set(nodes.map(n => n.id));
  for (const n of nodes) {
    if (n.kind === 'monitor.tree') for (const p of n.pins) kept.add(pinNodeId(n.id, p.id));
    // A Text view's item of a list, and its Auto's Detect encoding
    if (n.kind === 'monitor.text') {
      kept.add(textItemId(n.id));
      kept.add(textDetectId(n.id));
    }
    // The Entropy view's ops, and its item of a list
    if (n.kind === 'monitor.entropy') {
      kept.add(entropyItemId(n.id));
      kept.add(entropyId(n.id));
      kept.add(frequencyId(n.id));
    }
    // A Diff monitor's diff, and each side's Auto, Decode text and line index
    if (n.kind === 'monitor.diff') for (const id of diffHiddenIds(n.id)) kept.add(id);
    // A Check monitor's summary and its rows' ops
    if (n.kind === 'monitor.check') {
      kept.add(summaryId(n.id));
      for (const r of n.rows) for (const role of ROW_ROLES) kept.add(rowNodeId(n.id, r.id, role));
    }
  }
  // A wire's converter and a record's JSON keep their strips while their node is there: an
  // edit that leaves the graph as it was (a value written again) brings no sync to ask them
  // again, and one that removes them syncs, and the sync drops what the engine no longer has
  for (const id of resultIds) {
    if (!isConverterNode(id) && !isRecordJsonNode(id)) continue;
    if (kept.has(id.slice(0, id.indexOf('~')))) kept.add(id);
  }
  return kept;
}

export function withProbes(graph: BmGraph, probes: Iterable<BmGraph>): BmGraph {
  let out = graph;
  for (const p of probes) {
    out = {
      nodes: { ...out.nodes, ...p.nodes },
      wires: [...(out.wires ?? []), ...(p.wires ?? [])].sort((a, b) =>
        a.to < b.to ? -1 : a.to > b.to ? 1 : 0
      ),
      ...(out.chains || p.chains ? { chains: { ...p.chains, ...out.chains } } : {}),
    };
  }
  return out;
}

export function prefixProbe(graph: BmGraph, prefix: string): BmGraph {
  return {
    ...graph,
    nodes: Object.fromEntries(Object.entries(graph.nodes).map(([id, node]) => [prefix + id, node])),
    wires: (graph.wires ?? []).map(wire => ({
      ...wire,
      from: prefix + wire.from,
      to: prefix + wire.to,
    })),
  };
}

export interface ReportProbe {
  graph: BmGraph;
  sheet: BmSheet;
  sources: Readonly<Record<string, InlineDataDoc>>;
  prefix: string;
}

function levelKey(scope: EngineScope): string {
  return `${scope.base?.hash ?? ''}:${scope.prefix}`;
}

// Within an instance, only its inputs and calling parameters affect all of its nodes.
function cancellationKeys(graph: BmGraph, prefix: string): Record<string, string> {
  const inputs: string[] = [];
  let level = graph;
  for (const id of prefix.split('/').filter(Boolean)) {
    const instance = level.nodes[id];
    if (instance?.type !== 'chain') return {};
    const body = graph.chains?.[instance.chain];
    if (!body) return {};
    const calling = { ...instance, chain: '' };
    inputs.push(valueKeys({ ...level, nodes: { ...level.nodes, [id]: calling } })[id]);
    level = { ...body, nodes: body.nodes as BmGraph['nodes'], chains: graph.chains };
  }
  const keys = valueKeys(level);
  if (!inputs.length) return keys;
  return Object.fromEntries(
    Object.entries(keys).map(([id, key]) => [id, JSON.stringify([...inputs, key])])
  );
}

/**
 * A client whose node ids are the shown sheet's: inside a definition opened from an instance,
 * each is the engine's under the instance's path (its prefix and the id)
 */
setWireSource(wireSource);
setChainTitleOfDiagnostic((id, definition) =>
  chainDiagnosticTitle(engineScope().sheet, id, definition)
);
// What a Chain input feeds inside an instance says "no input" when its port has neither a wire
// nor a default
setBoundaryHasValue(chainInputHasValue);

/**
 * An engine node an error names, as the shown sheet names it: inside an instance, the id under the
 * instance's path (`n5/rev` → `rev`; `n5/part/dec` → `part/dec`, the inner instance's); a node
 * outside the path keeps its engine path behind a `/` (`/src`), never an id of the shown sheet
 */
export function shownErrorNode(prefix: string, node: string | undefined): string | undefined {
  if (!prefix || node === undefined) return node;
  return node.startsWith(prefix) ? node.slice(prefix.length) : '/' + node;
}

function shownStatus(prefix: string, st: BmNodeStatus): BmNodeStatus {
  if (!prefix || !st.error?.node) return st;
  return { ...st, error: { ...st.error, node: shownErrorNode(prefix, st.error.node) } };
}

/**
 * A shown node's value in the engine: under the instance's path; a Chain input's is what feeds the
 * instance's port (it has no engine node of its own inside an instance)
 */
function engineEnd(prefix: string, node: string, port: string | undefined) {
  if (!prefix) return { node, port };
  const shown = useSheetStore.getState().nodes.find(n => n.id === node);
  // Under an instance run per item or repeating, a Chain input's value is its item's (or its
  // pass's): the engine gives it by the node's own path
  if (shown?.kind === 'chainInput' && Object.keys(stepOptions(prefix + node)).length)
    return { node: prefix + node, port };
  if (shown?.kind === 'chainInput') {
    const end = chainInputEnd(node);
    if (end) return { node: end.node, port: end.port === 'out' ? undefined : end.port };
  }
  return { node: prefix + node, port };
}

function scopedClient(client: BmClient, prefix: () => string): BmClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === 'request')
        return (
          node: string,
          port: string | undefined,
          offset: number,
          length: number,
          options: BmRequestOptions = {}
        ) => {
          const end = engineEnd(prefix(), node, port);
          // Under an instance run per item or repeating: the item and pass the stepper shows
          return target.request(end.node, end.port, offset, length, {
            ...options,
            ...stepOptions(end.node),
          });
        };
      if (prop === 'cancelNode') return (node: string) => target.cancelNode(prefix() + node);
      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function'
        ? (value as (...a: unknown[]) => unknown).bind(target)
        : value;
    },
  });
}

class Runtime {
  private started = false;
  private sync: GraphSync | null = null;
  private client: BmClient | null = null;
  private scoped: BmClient | null = null;
  /** What the engine computes, and the shown sheet's place in it (open-chain.ts) */
  private scope: EngineScope = {
    sheet: { nodes: [], edges: [] },
    alone: false,
    prefix: '',
    inner: null,
    base: null,
  };
  /** The graph the engine was last given */
  private graph: BmGraph | null = null;
  /** The shown sheet's inner nodes' statuses are asked while one is under way, again after */
  private innerStatusBusy = false;
  private innerStatusAgain = false;
  private strips = new Map<string, BmRequest>();
  /** Engine restarts since the last result: two in a row and the sheet says so */
  private goneStreak = 0;
  private statsTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Strips asked again once for their size: a value that finished before its strip's reply */
  private treeDetections = new Map<string, string>();
  private sizeAsked = new Set<string>();
  /** Graphs computed beside the sheet's, by name (`setProbe`) */
  private probes = new Map<
    string,
    { graph: BmGraph; report?: ReportProbe; runtime?: ReportRuntime }
  >();
  /** The graph sent again after a probe came or went */
  private probesChanged: (() => void) | null = null;
  /** Each wait for nodes to reach the engine, checked after every sync */
  private sentWaiters = new Set<() => void>();
  /** Told whenever what the engine has may have changed: a sync, a refusal, a load, a failure */
  private syncListeners = new Set<() => void>();

  /** Calls `fn` at each sync event (see `syncListeners`); returns the unsubscribe */
  onSyncChange(fn: () => void): () => void {
    this.syncListeners.add(fn);
    return () => {
      this.syncListeners.delete(fn);
    };
  }

  private syncChanged(): void {
    for (const fn of [...this.syncListeners]) fn();
  }

  /**
   * Whether the engine has an input node's value as the sheet shown wants it (`same` says whether
   * the engine's value is that one): `sent`, `waiting` (a sync or a load not landed yet), or
   * `refused` and why (the engine refused this value and holds another). Before the
   * shown sheet's graph has landed, the engine's nodes are another sheet's (ids repeat between
   * sheets): nothing counts as sent then. A node the engine has no input for, once the graph is
   * the shown sheet's, counts as sent: the read says what's wrong
   */
  inputSent(
    id: string,
    same: (engine: BmInputValue) => boolean
  ): 'sent' | 'waiting' | { refused: BmErrorInfo } {
    const sync = this.sync;
    if (!sync?.current) return 'waiting';
    const ev = this.engineInput(id);
    if (!ev || same(ev)) return 'sent';
    const node = this.scope.prefix + id;
    if (!sync.inputRefused(node, same)) return 'waiting';
    return {
      refused: this.inputRefusals.get(node) ?? { key: 'engine.errors.ioError', values: {} },
    };
  }
  /**
   * Why the engine refused a hidden node's edit, by node: a probe's refusal stands while the sync
   * keeps it (its edit isn't sent again); another hidden node's is the last batch's (sent again
   * with each batch)
   */
  private probeRefusals = new Map<string, BmErrorInfo>();
  private batchRefusals = new Map<string, BmErrorInfo>();
  /** Why the engine last refused an input node's value, by its engine id */
  private inputRefusals = new Map<string, BmErrorInfo>();

  /**
   * A graph the engine computes beside the sheet's, until it's set to null: its node ids must be no
   * sheet's (under `probePrefix`, which the sync tells its edits by)
   */
  setProbe(name: string, graph: BmGraph | null, report?: ReportProbe): void {
    this.probes.get(name)?.runtime?.dispose();
    if (graph) {
      const runtime = report
        ? new ReportRuntime(
            () => this.rawClient(),
            () => this.probesChanged?.(),
            true
          )
        : undefined;
      this.probes.set(name, { graph, report, runtime });
    } else if (!this.probes.delete(name)) return;
    this.start();
    this.probesChanged?.();
  }

  /** The client with the engine's own node ids, never a shown level's path: what a probe reads */
  async engineClient(): Promise<BmClient> {
    return this.rawClient();
  }

  /** Resolves once the engine has every one of these nodes (a probe's, sent with the next sync) */
  whenSent(ids: readonly string[], timeoutMs = 20000, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        this.sentWaiters.delete(check);
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        cleanup();
        const reason: unknown = signal?.reason;
        reject(reason instanceof Error ? reason : new DOMException('Aborted', 'AbortError'));
      };
      const check = () => {
        const nodes = this.sync?.engineGraph?.nodes;
        if (nodes && ids.every(id => id in nodes)) {
          cleanup();
          resolve();
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(i18n.t('tools.bitsmixer.library.checks.sendTimeout')));
      }, timeoutMs);
      this.sentWaiters.add(check);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      else check();
    });
  }

  private cancelledByLevel = new Map<string, Record<string, string>>();

  private reportsChanged: (() => void) | null = null;
  private reports: ReportRuntime | null = null;

  private projectReports(graph: BmGraph): BmGraph {
    const tabs = useSheetsStore.getState();
    const shown = useSheetStore.getState();
    const inner = this.scope.inner;
    return (
      this.reports?.project(
        graph,
        this.scope.sheet,
        useSourceStore.getState().sources,
        this.scope.base ? 'definition:' + this.scope.base.id : 'sheet:' + tabs.activeId,
        this.scope.prefix,
        tabs.documentLoad,
        shown.loads,
        inner ? { hash: inner.hash, nodes: shown.nodes } : undefined
      ) ?? graph
    );
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    const reports = (this.reports = new ReportRuntime(
      () => this.rawClient(),
      () => this.reportsChanged?.()
    ));
    this.sync = new GraphSync(() => this.rawClient(), {
      synced: () => {
        const store = useEngineStore.getState();
        if (store.problem?.kind === 'load') store.setProblem(null);
        for (const check of [...this.sentWaiters]) check();
        this.syncChanged();
        reports.synced();
        for (const probe of this.probes.values()) probe.runtime?.synced();
        this.refreshAll();
      },
      refused: (edit, error) => {
        const target = editNode(edit);
        const why = { key: error.key ?? 'engine.errors.ioError', values: error.values ?? {} };
        // An input's value refused: its field says why while the engine holds another value
        if (target && ('setInput' in edit || ('addNode' in edit && edit.addNode.type === 'input')))
          this.inputRefusals.set(target, why);
        if (!target || !isHiddenNode(target)) return;
        (isProbeNode(target) ? this.probeRefusals : this.batchRefusals).set(target, why);
      },
      settled: () => {
        const graph = this.sync?.engineGraph;
        if (graph) {
          const contents = reports.contentInUse();
          for (const probe of this.probes.values()) {
            for (const id of probe.runtime?.contentInUse() ?? []) contents.add(id);
          }
          this.client?.checkpoint(graph, contents);
        }
        const standing = this.sync?.refusedProbeNodes() ?? new Set<string>();
        for (const id of [...this.probeRefusals.keys()])
          if (!standing.has(id)) this.probeRefusals.delete(id);
        const refused = Object.fromEntries([...this.probeRefusals, ...this.batchRefusals]);
        this.batchRefusals.clear();
        useEngineStore.getState().settle(refused);
        this.syncChanged();
      },
      loadRefused: error => {
        const message = error.key
          ? errorText({ key: error.key, values: error.values ?? {} })
          : error.message;
        useEngineStore.getState().setProblem({ kind: 'load', message });
        this.syncChanged();
      },
      unavailable: error => {
        const offline = isEngineOffline(error);
        useEngineStore
          .getState()
          .setProblem({ kind: 'unavailable', message: error.message, offline });
        // During the start, the start's loader says it, with Retry
        reportStartFailure(error.message, offline);
        this.syncChanged();
      },
    });
    let last = currentSheet();
    this.scope = engineScope();
    let lastBase = scopeGraph(this.scope);
    let lastGraph = this.projectReports(lastBase);
    this.graph = lastGraph;
    let lastWork = scopeGraph(this.scope, false);
    const combined = (graph: BmGraph) =>
      this.probes.size
        ? withProbes(
            graph,
            [...this.probes.values()].map(probe => {
              const { report, runtime } = probe;
              if (!report || !runtime) return probe.graph;
              return prefixProbe(
                runtime.project(
                  report.graph,
                  report.sheet,
                  report.sources,
                  report.prefix,
                  '',
                  0,
                  0,
                  undefined,
                  report.prefix
                ),
                report.prefix
              );
            })
          )
        : graph;
    this.sync.update(combined(lastGraph), lastGraph);
    // The graph follows the sheet and its sources' values (a file embedded, a link resolved)
    const changed = (reuseProjection = false) => {
      const prevScope = this.scope;
      this.scope = engineScope();
      if (!reuseProjection) lastBase = scopeGraph(this.scope);
      const graph = this.projectReports(lastBase);
      const work = reuseProjection ? lastWork : scopeGraph(this.scope, false);
      if (work !== lastWork && JSON.stringify(work) !== JSON.stringify(lastWork)) {
        const before = cancellationKeys(lastWork, prevScope.prefix);
        const after = cancellationKeys(work, this.scope.prefix);
        const base = `${this.scope.base?.hash ?? ''}:`;
        for (const [level, parked] of this.cancelledByLevel) {
          if (!level.startsWith(base)) continue;
          const keys = cancellationKeys(work, level.slice(base.length));
          for (const id of Object.keys(parked)) {
            if (parked[id] !== keys[id]) delete parked[id];
          }
          if (!Object.keys(parked).length) this.cancelledByLevel.delete(level);
        }
        const engine = useEngineStore.getState();
        const clear = Object.keys(engine.cancelled).filter(id => before[id] !== after[id]);
        if (clear.length) {
          engine.setCancelled(clear, false);
          reports.run(clear.map(id => this.scope.prefix + id));
        }
        lastWork = work;
      }
      if (JSON.stringify(graph) !== JSON.stringify(lastGraph)) {
        lastGraph = graph;
        this.graph = graph;
        this.sync?.update(combined(graph), graph);
        // A Diff's diffs that left the graph (an input unwired mid-run, its mode changed) aren't
        // running any more: the sheet's own nodes, or inside an instance the version shown's
        const shown = shownNodes(graph, this.scope);
        if (shown) clearGoneDiffs(shown);
      } else if (this.scope.prefix && !reuseProjection) {
        // The engine's graph is the same, the shown sheet's nodes aren't (a node added inside)
        this.refreshAll();
      }
      if (this.sync?.engineGraph && !this.sync.syncing) reports.synced();
    };
    this.probesChanged = () => this.sync?.update(combined(lastGraph), lastGraph);
    this.reportsChanged = () => changed(true);
    let loads = useSheetStore.getState().loads;
    let { activeId: activeTab, documentLoad } = useSheetsStore.getState();
    useSheetStore.subscribe(state => {
      if (state.loads !== loads) {
        // Another sheet (a tab, an Open): the engine loads its graph, and what it said about the
        // nodes of the one before goes, as node ids repeat between sheets
        loads = state.loads;
        last = currentSheet();
        const previous = this.scope;
        this.scope = engineScope();
        lastBase = scopeGraph(this.scope);
        const graph = this.projectReports(lastBase);
        const tab = useSheetsStore.getState();
        const newDocument = tab.documentLoad !== documentLoad;
        if (
          !newDocument &&
          tab.activeId === activeTab &&
          levelKey(previous) !== levelKey(this.scope)
        ) {
          const ids = Object.keys(useEngineStore.getState().cancelled);
          if (ids.length) {
            const keys = cancellationKeys(lastWork, previous.prefix);
            this.cancelledByLevel.set(
              levelKey(previous),
              Object.fromEntries(ids.filter(id => keys[id]).map(id => [id, keys[id]]))
            );
          }
        } else {
          this.cancelledByLevel.clear();
          if (tab.activeId !== activeTab) reports.forgetStops();
        }
        activeTab = tab.activeId;
        documentLoad = tab.documentLoad;
        this.forgetNodes();
        const level = levelKey(this.scope);
        const parked = this.cancelledByLevel.get(level);
        this.cancelledByLevel.delete(level);
        lastWork = scopeGraph(this.scope, false);
        if (parked) {
          const keys = cancellationKeys(lastWork, this.scope.prefix);
          const ids = Object.keys(parked).filter(id => parked[id] === keys[id]);
          const engine = useEngineStore.getState();
          engine.mergeStatus(
            Object.fromEntries(ids.map(id => [id, { state: 'cancelled' }])),
            engine.generation
          );
          if (ids.length) engine.setCancelled(ids, true);
        }
        const sameGraph = JSON.stringify(graph) === JSON.stringify(lastGraph);
        // A definition opened from an instance: the engine keeps the same graph, its values
        // are read under the instance's path
        if (sameGraph) {
          reports.synced();
          this.refreshAll();
          // Back on the tab: its nodes' statuses, asked once (the events say only what changes)
          if (!this.scope.prefix) void this.tabStatus();
          return;
        }
        lastGraph = graph;
        this.graph = graph;
        this.sync?.reload(combined(lastGraph), lastGraph);
        return;
      }
      const current = currentSheet();
      if (
        current.nodes === last.nodes &&
        current.edges === last.edges &&
        current.chains === last.chains
      )
        return;
      const previous = last;
      last = current;
      if (
        positionCommitInProgress() ||
        (last.edges === previous.edges &&
          last.chains === previous.chains &&
          movedPositionsOnly(last.nodes, previous.nodes))
      )
        return;
      // Report edits only change the base graph when they change its wires or hidden view ops.
      if (
        last.edges === previous.edges &&
        last.chains === previous.chains &&
        last.nodes.length === previous.nodes.length &&
        last.nodes.every((node, at) => {
          const old = previous.nodes[at];
          return (
            node === old ||
            (node.kind === 'monitor.report' &&
              old.kind === 'monitor.report' &&
              node.id === old.id &&
              reportViewGraphKey(node) === reportViewGraphKey(old))
          );
        })
      ) {
        changed(true);
        return;
      }
      const kept = keptResults(last.nodes, Object.keys(useEngineStore.getState().results));
      useEngineStore.getState().prune(kept);
      changed();
    });
    // The levels above a definition shown (the tab's sheet, its instances' versions) change
    // with its edits
    useOpenChain.subscribe((state, prev) => {
      if (positionCommitInProgress()) return;
      if (state.above === prev.above && state.levels === prev.levels) return;
      // A level opened or left: the sheet shown is loaded right after, and that sync follows it
      if (state.levels.length !== prev.levels.length) return;
      changed();
    });
    useChainsStore.subscribe((state, prev) => {
      if (state.revision !== prev.revision && !positionCommitInProgress()) changed();
    });
    // Another item or pass in the stepper: what's under the instance is asked for again; another
    // instance stepped (or none) starts at its first
    let steppedPath = steppedInstance()?.path ?? '';
    useOpenChain.subscribe(() => {
      const now = steppedInstance()?.path ?? '';
      if (now !== steppedPath) {
        steppedPath = now;
        resetStep();
      }
    });
    useChainStep.subscribe((state, prev) => {
      if (state.item !== prev.item || state.pass !== prev.pass) this.refreshAll();
    });
    // A pin's path being typed: the engine checks it (projection/hidden-ids.ts, `~check`); a copy's probe
    let drafts = usePinDrafts.getState().drafts;
    let probes = usePinDrafts.getState().probes;
    let queries = usePinDrafts.getState().queries;
    let completes = usePinDrafts.getState().completes;
    // A Text view's item of a list, the encodings its Auto found
    let steps = usePinDrafts.getState().steps;
    let detected = usePinDrafts.getState().detected;
    usePinDrafts.subscribe(state => {
      if (
        state.drafts === drafts &&
        state.probes === probes &&
        state.queries === queries &&
        state.completes === completes &&
        state.steps === steps &&
        state.detected === detected
      ) {
        return;
      }
      drafts = state.drafts;
      probes = state.probes;
      queries = state.queries;
      completes = state.completes;
      steps = state.steps;
      detected = state.detected;
      changed();
    });
    let sources = useSourceStore.getState().sources;
    useSourceStore.subscribe(state => {
      if (state.sources === sources) return;
      sources = state.sources;
      changed();
    });
  }

  /**
   * The client, started at the first need, its node ids the shown sheet's (inside a definition
   * opened from an instance, the engine's under its path)
   */
  async ensureClient(): Promise<BmClient> {
    const client = await this.rawClient();
    this.scoped ??= scopedClient(client, () => this.scope.prefix);
    return this.scoped;
  }

  /** The client with the engine's own node ids; its events feed the engine store */
  private async rawClient(): Promise<BmClient> {
    if (this.client) return this.client;
    const client = await engineClient();
    if (!this.client) {
      this.client = client;
      client.on(e => this.onClientEvent(e));
    }
    return this.client;
  }

  /** Another sheet is shown: the strips asked for the one before are cancelled, its results go */
  private forgetNodes(): void {
    for (const r of this.strips.values()) r.cancel();
    this.strips.clear();
    this.treeDetections.clear();
    for (const t of this.retryTimers.values()) clearTimeout(t);
    this.retryTimers.clear();
    this.sizeAsked.clear();
    useEngineStore.getState().forgetNodes();
  }

  /** Every engine node's status of the graph, asked once */
  private async tabStatus(): Promise<void> {
    if (!this.client) return;
    const level = levelKey(this.scope);
    const { activeId, documentLoad } = useSheetsStore.getState();
    try {
      const r = await this.client.status();
      const tab = useSheetsStore.getState();
      if (
        levelKey(this.scope) !== level ||
        tab.activeId !== activeId ||
        tab.documentLoad !== documentLoad
      )
        return;
      this.mergeStatus(r.nodes, r.generation);
    } catch (error) {
      console.warn('BitsMixer: the statuses failed', error);
    }
  }

  /**
   * Merge status for this generation and refresh result strips whose cancellation just cleared.
   */
  private mergeStatus(given: Record<string, BmNodeStatus>, generation: number): void {
    const nodes = withDiffStatuses(
      given,
      useEngineStore.getState().status,
      this.graph ? shownNodes(this.graph, this.scope) : undefined
    );
    const engine = useEngineStore.getState();
    const before = engine.cancelled;
    engine.mergeStatus(nodes, generation);
    const after = useEngineStore.getState().cancelled;
    const resumed = Object.keys(nodes).filter(id => before[id] && !after[id]);
    if (resumed.length) this.reports?.run(resumed.map(id => this.scope.prefix + id));
    for (const id of resumed) this.refreshStrip(id);
  }

  private onClientEvent(e: BmClientEvent): void {
    const store = useEngineStore.getState();
    if (e.type === 'status') {
      if (e.generation === this.client?.generation) {
        for (const { error } of Object.values(e.nodes)) {
          if (error?.key === 'engine.errors.ioError') {
            linkReadFailed(error.node, error.values?.fileStamp);
          }
        }
      }
      // Inside an instance, the shown nodes' statuses are the inner ones, asked by path
      if (this.scope.prefix) {
        void this.innerStatus();
        return;
      }
      const before = store.status;
      this.mergeStatus(e.nodes, e.generation);
      for (const [id, s] of Object.entries(e.nodes)) {
        const result = useEngineStore.getState().results[id];
        // A value whose size wasn't known has finished: ask its strip again for the size
        if (
          (s.state === 'done' || s.state === 'cut') &&
          before[id]?.state !== s.state &&
          result?.size === null
        ) {
          this.refreshStrip(id);
        }
      }
      this.watchStats(
        Object.values(useEngineStore.getState().status).some(s => s.state === 'running')
      );
    } else if (e.type === 'engine-gone') {
      // Its runs went with it: a node it said was running isn't, and the next engine's quick run
      // may say nothing at all (a node stuck busy after a cancel past its deadline)
      store.engineGone();
      this.watchStats(false);
      this.goneStreak++;
      if (this.goneStreak >= 2) {
        store.setProblem({ kind: 'failing', reason: e.reason });
        // Never started at all: the start's loader says so, with Retry
        reportStartFailure(`the engine stopped: ${e.reason}`);
      }
    }
  }

  /** While work goes on, the engine's spill (for the Spilling state) twice a second */
  private watchStats(running: boolean): void {
    if (running && !this.statsTimer) {
      this.statsTimer = setInterval(() => {
        void this.client
          ?.stats()
          .then(s => useEngineStore.getState().setSpilled(Number(s.spillLiveBytes ?? 0)))
          .catch(() => undefined);
      }, 500);
    } else if (!running && this.statsTimer) {
      clearInterval(this.statsTimer);
      this.statsTimer = null;
    }
  }

  /** Every engine node's strip, after a sync */
  /**
   * An input node's value as the engine has it (the last edit it accepted), or null: an Input's
   * editor reads the engine's windows of it through its patch
   */
  engineInput(id: string): BmInputValue | null {
    const n = this.engineNodes()?.[id];
    return n && n.type === 'input' ? n.value : null;
  }

  /** An engine node's parameters as the engine has them (the last sync), or null */
  engineParams(id: string): Record<string, unknown> | null {
    const n = this.engineNodes()?.[id];
    return n && n.type === 'op' ? ((n.params ?? {}) as Record<string, unknown>) : null;
  }

  /**
   * The engine's nodes as the shown sheet names them: the graph's, or inside an instance the
   * nodes of the version shown (each the engine's under the instance's path)
   */
  private engineNodes(): BmChain['nodes'] | undefined {
    const graph = this.sync?.engineGraph;
    if (!graph || !this.scope.prefix) return graph?.nodes;
    const inner = this.scope.inner;
    // The version shown's nodes: from the catalogue, as the engine has it once the sync is done
    return inner
      ? (graph.chains?.[inner.hash]?.nodes ??
          useSheetStore.getState().chains?.graph[inner.hash]?.nodes)
      : undefined;
  }

  /** Each shown node's value key: inside an instance, its path's under the instance's key */
  private scopedKeys(graph: BmGraph): Record<string, string> {
    const keys = valueKeys(graph);
    const { prefix } = this.scope;
    if (!prefix) return keys;
    const out: Record<string, string> = {};
    for (const id of Object.keys(this.engineNodes() ?? {})) {
      // Under a stepped instance, the item and pass shown are part of the value
      const key = windowValueKey(keys, prefix + id, 'value' + stepKey(prefix + id));
      if (key !== undefined) out[id] = key;
    }
    return out;
  }

  /** The shown nodes' statuses inside an instance, asked by their paths */
  private async innerStatus(): Promise<void> {
    if (!this.scope.prefix || !this.client) return;
    if (this.innerStatusBusy) {
      this.innerStatusAgain = true;
      return;
    }
    this.innerStatusBusy = true;
    try {
      do {
        this.innerStatusAgain = false;
        const prefix = this.scope.prefix;
        const level = levelKey(this.scope);
        const { activeId, documentLoad } = useSheetsStore.getState();
        const ids = Object.keys(this.engineNodes() ?? {});
        if (!ids.length) break;
        // The stepped instance's items and passes, for the stepper's counts
        const stepped = steppedInstance();
        const asked = ids.map(id => prefix + id);
        if (stepped) asked.push(stepped.path);
        const r = await this.client.status(asked);
        // Another level shown meanwhile: its nodes are asked for, not these
        const tab = useSheetsStore.getState();
        if (
          levelKey(this.scope) !== level ||
          tab.activeId !== activeId ||
          tab.documentLoad !== documentLoad
        ) {
          this.innerStatusAgain = !!this.scope.prefix;
          continue;
        }
        if (stepped) {
          const st = r.nodes[stepped.path];
          // A run that failed on an item names the list's count in its error
          const items =
            st?.lift?.items ??
            (st?.error?.values?.items === undefined ? undefined : Number(st.error.values.items));
          setStepCounts(items, st?.repeat?.passes || undefined);
        }
        const nodes: Record<string, BmNodeStatus> = {};
        for (const id of ids) {
          const st = r.nodes[prefix + id];
          if (st) nodes[id] = shownStatus(prefix, st);
        }
        const before = useEngineStore.getState().status;
        this.mergeStatus(nodes, r.generation);
        // A value whose size wasn't known has finished: its strip is asked again for the size
        for (const [id, st] of Object.entries(nodes)) {
          const result = useEngineStore.getState().results[id];
          if (
            (st.state === 'done' || st.state === 'cut') &&
            before[id]?.state !== st.state &&
            result?.size === null
          )
            this.refreshStrip(id);
        }
        this.watchStats(Object.values(nodes).some(st => st.state === 'running'));
      } while (this.innerStatusAgain);
    } catch (error) {
      console.warn('BitsMixer: the inner statuses failed', error);
    } finally {
      this.innerStatusBusy = false;
    }
  }

  /**
   * A parameter of a node as the engine has it (its last edit the engine took), or undefined when
   * the engine has no such node at the top level
   */
  engineParam(node: string, param: string): unknown {
    const n = this.sync?.engineGraph?.nodes[node];
    return n && 'params' in n ? n.params?.[param] : undefined;
  }

  refreshAll(): void {
    const graph = this.sync?.engineGraph;
    const nodes = this.engineNodes();
    if (!graph || !nodes) return;
    // The keys first: what reads a node's value asks again only when its key changed
    useEngineStore.getState().setKeys(this.scopedKeys(graph));
    if (this.client) useEngineStore.getState().setSynced(this.client.generation);
    this.detectTreeBytes();
    this.sizeAsked.clear();
    for (const id of Object.keys(nodes)) this.refreshStrip(id);
    // Strips of nodes no longer in the engine (a file node without its file) go
    for (const id of Object.keys(useEngineStore.getState().results)) {
      if (!nodes[id]) useEngineStore.getState().setResult(id, null);
    }
    if (this.scope.prefix) void this.innerStatus();
  }

  private detectTreeBytes(): void {
    const client = this.client;
    if (!client) return;
    // A definition serves every instance, so its pending rules detect each value independently.
    if (this.scope.alone || this.scope.inner) {
      this.treeDetections.clear();
      return;
    }
    const { keys, cancelled } = useEngineStore.getState();
    const seen = new Set<string>();
    const sheet = currentSheet();
    // One slot's or cell's bytes: its hidden Detect encoding asked once per value, the answer
    // kept as the rule (text, or Base64)
    const detect = (
      id: string,
      edge: BmEdge,
      token: string,
      finish: (rule: 'text' | 'base64') => void
    ) => {
      if (missingInput(sheet, edge.from.node) !== null) return;
      const fromEnd = engineEndOf(sheet, edge.from);
      const input = sheet.nodes.find(source => source.id === fromEnd?.node);
      // Opening an empty Input's editor creates its source before the first bytes are committed.
      if (
        input?.kind === 'input' &&
        input.source &&
        useSourceStore.getState().sources[input.source]?.size === 0
      )
        return;
      const key = keys[id];
      if (!key) return;
      seen.add(token);
      if (this.treeDetections.get(token) === key) return;
      this.treeDetections.set(token, key);
      const request = client.request(id, 'content', 0, 4, {
        priority: STRIP_PRIORITY,
        ...stepOptions(id),
      });
      void request.result.then(
        window => {
          if (
            this.client !== client ||
            this.scope.alone ||
            this.scope.inner ||
            this.treeDetections.get(token) !== key ||
            useEngineStore.getState().keys[id] !== key
          )
            return;
          const content = new TextDecoder().decode(window.bytes);
          finish(content === 'text' || content === 'json' ? 'text' : 'base64');
        },
        error => {
          if (this.treeDetections.get(token) !== key) return;
          if (
            error instanceof BmError &&
            (error.code === 'stale' || error.code === 'engine-gone')
          ) {
            this.treeDetections.delete(token);
            if (error.code === 'stale' && this.client === client) this.detectTreeBytes();
          }
        }
      );
    };
    for (const node of sheet.nodes) {
      if (cancelled[node.id]) continue;
      if (node.kind === 'op' && node.op === TEMPLATE_OP) {
        for (const rule of templateRules(node.params)) {
          if (rule.bytes !== 'detect') continue;
          const port = templatePortId(rule.name);
          const edge = sheet.edges.find(e => e.to.node === node.id && e.to.port === port);
          if (!edge) continue;
          const token = `${node.id}\u0000${rule.name}\u0000${edge.from.node}.${edge.from.port}`;
          detect(templateDetectId(node.id, rule.name), edge, token, bytes =>
            finishTemplateBytes(node.id, rule.name, edge.from, bytes)
          );
        }
        continue;
      }
      if (node.kind !== 'tree') continue;
      for (const row of node.rows) {
        const pending = row.bytesPending;
        if (!pending) continue;
        const port = row.id + ':' + pending.role;
        const edge = sheet.edges.find(edge => edge.to.node === node.id && edge.to.port === port);
        if (!edge) continue;
        const { token } = pending;
        detect(treeDetectId(node.id, port), edge, token, bytes =>
          finishTreeBytes(node.id, token, bytes)
        );
      }
    }
    for (const token of this.treeDetections.keys()) {
      if (!seen.has(token)) this.treeDetections.delete(token);
    }
  }

  refreshStrip(id: string): void {
    const client = this.client;
    if (!client || useEngineStore.getState().cancelled[id]) return;
    if (!this.engineNodes()?.[id]) return;
    // A hidden node (a text monitor's line index) has no strip: its monitor asks what it needs.
    // A pin's has one: its row shows it, and downstream waits on it. So does a Text
    // view's item of a list: the view learns the item's size from it
    // A Check monitor's rows: the ops whose values its words read, and its summary
    // A record's JSON: a Text view shows it, and learns its size from its strip
    // A wire's converter: its chip shows its state and error, its port the value
    if (
      isHiddenNode(id) &&
      !isPinNode(id) &&
      !id.endsWith('~item') &&
      !isCheckStripNode(id) &&
      !isRecordJsonNode(id) &&
      !isConverterNode(id)
    )
      return;
    // An input without a value: the strip says so, and nothing is asked (the engine would give
    // an empty value)
    // A converter's: its wire's start's
    const conv = converterReceiver(id);
    const sheetNow = currentSheet();
    const convFrom = conv
      ? sheetNow.edges.find(e => e.to.node === conv.node && e.to.port === conv.port)?.from.node
      : undefined;
    if (missingInput(sheetNow, convFrom ?? id) !== null) {
      this.strips.get(id)?.cancel();
      this.strips.delete(id);
      useEngineStore.getState().setResult(id, null);
      return;
    }
    this.strips.get(id)?.cancel();
    clearTimeout(this.retryTimers.get(id));
    const node = sheetNow.nodes.find(n => n.id === id);
    const chain = node?.kind === 'chain';
    const first = node?.kind === 'op' || chain ? firstOutputPort(node) : 'out';
    if (chain && !first) return;
    const format =
      !!node && !!first && outputTypeOf(sheetNow, { node: id, port: first }) === 'bytes';
    const end = engineEnd(this.scope.prefix, id, chain ? first : undefined);
    const r = client.request(end.node, end.port, 0, STRIP_WINDOW, {
      priority: STRIP_PRIORITY,
      ...(format ? { format: true } : {}),
      ...stepOptions(end.node),
    });
    const key = useEngineStore.getState().keys[id];
    this.strips.set(id, r);
    r.result.then(
      async w => {
        if (isVSCode && this.strips.get(id) === r && (w.state === 'done' || w.state === 'cut')) {
          // The worker reads a private copy. Check the original through the extension before
          // showing a finished result, even if its editor never lost focus.
          await import('@/bitsmixer/features/document/links')
            .then(({ checkLinksAfterRun }) => checkLinksAfterRun())
            .catch(error => console.warn('BitsMixer: linked file check failed', error));
        }
        if (this.strips.get(id) !== r) return;
        this.strips.delete(id);
        if (isVSCode && missingInput(currentSheet(), id) !== null) return;
        this.goneStreak = 0;
        const store = useEngineStore.getState();
        if (store.problem?.kind === 'failing') store.setProblem(null);
        // The value finished before this reply came (its status said done first): its size is
        // known now, so ask once more
        const state = store.status[id]?.state;
        if (w.size === null && (state === 'done' || state === 'cut') && !this.sizeAsked.has(id)) {
          this.sizeAsked.add(id);
          setTimeout(() => this.refreshStrip(id), 0);
        }
        // A complete value: the node's run is over, whatever status came last or never came
        if (w.size !== null && (w.state === 'done' || w.state === 'cut')) {
          store.endRuns([id], w.state);
        }
        store.setResult(id, {
          head: w.bytes.slice(0, HEAD_BYTES),
          size: w.size,
          known: w.bytes.byteLength,
          state: w.state,
          cut: w.cut,
          ...(w.repeat ? { repeat: w.repeat } : {}),
          ...(w.lift ? { lift: w.lift } : {}),
          ...(w.formats ? { formats: w.formats } : {}),
          // The same key and content as the strip shown: setResult keeps that one
          ...(key !== undefined ? { key } : {}),
        });
        if (isPinNode(id)) this.detectTreeBytes();
        this.pinAnswered(id);
      },
      (error: unknown) => {
        if (this.strips.get(id) !== r) return;
        this.strips.delete(id);
        this.onStripError(id, error);
      }
    );
  }

  private onStripError(id: string, error: unknown): void {
    const store = useEngineStore.getState();
    if (!(error instanceof BmError)) {
      console.error('BitsMixer: a result failed', error);
      return;
    }
    switch (error.code) {
      case 'stale':
        // An edit made it stale: the sync after the edit asks again
        return;
      case 'cancelled':
        if (store.cancelled[id]) {
          const prev = store.results[id];
          store.setResult(id, {
            head: prev?.head ?? new Uint8Array(0),
            size: null,
            known: 0,
            state: 'cancelled',
          });
        }
        return;
      case 'engine-gone': {
        // The client replays the graph at the next call: ask again shortly
        this.retryTimers.set(
          id,
          setTimeout(() => this.refreshStrip(id), 100)
        );
        return;
      }
      case 'op-error':
      case 'refused':
        // A linked file that can't be read in a run has changed under it (bitsmixer-sources.md
        // 2.4: Chrome's NotReadableError, Safari's NotFoundError): its source says so, with Reload
        if ((error.key ?? 'engine.errors.ioError') === 'engine.errors.ioError') {
          linkReadFailed(error.node ?? id, error.values?.fileStamp);
        }
        // The value ended in its error: the node's run is over, as for a complete value, whatever
        // status came last (a snapshot taken while it ran) or never came. Its status gives way to
        // the error below, so the icon shows the refusal, not the spinner
        store.endRuns([id]);
        store.setResult(id, {
          head: new Uint8Array(0),
          size: null,
          known: 0,
          state: 'error',
          error: {
            key: error.key ?? 'engine.errors.ioError',
            values: error.values ?? {},
            node: shownErrorNode(this.scope.prefix, error.node),
          },
        });
        this.pinAnswered(id);
        return;
      default:
        console.warn('BitsMixer: a result failed', error);
    }
  }

  /**
   * A pin's value came, or its problem: what its monitor feeds asks again, so a node
   * downstream waits while there's no value and recovers by itself when it comes back
   */
  private pinAnswered(id: string): void {
    if (!isPinNode(id)) return;
    const tree = id.slice(0, id.indexOf('~'));
    for (const d of downstreamOf(currentSheet(), tree)) this.refreshStrip(d);
  }

  /** Cancel (4.5): this node and what waits on it */
  cancel(id: string): void {
    const ids = [id, ...downstreamOf(currentSheet(), id)];
    useEngineStore.getState().setCancelled(ids, true);
    this.reports?.cancel(ids.map(node => this.scope.prefix + node));
    // Cancel ends the run on the page at once: nothing spins, even when the engine's answer never
    // comes (its worker terminated)
    useEngineStore.getState().endRuns(ids, 'cancelled');
    for (const n of ids) {
      this.strips.get(n)?.cancel();
      // Inside an instance, every shown node's requests are its path's
      if (this.scope.prefix || this.engineNodes()?.[n]?.type === 'chain') {
        void this.client?.cancelNode(this.scope.prefix + n).catch(error => {
          console.warn('BitsMixer: could not cancel the chain requests', error);
        });
      }
    }
  }

  /** Run after a cancel: this node and what waits on it */
  run(id?: string): void {
    const ids =
      id === undefined
        ? Object.keys(useEngineStore.getState().cancelled)
        : [id, ...downstreamOf(currentSheet(), id)];
    const level = levelKey(this.scope);
    if (id === undefined) this.cancelledByLevel.clear();
    for (const n of ids) {
      for (const parked of this.cancelledByLevel.keys()) {
        if (parked.startsWith(`${level}${n}/`)) this.cancelledByLevel.delete(parked);
      }
    }
    useEngineStore.getState().setCancelled(ids, false);
    this.reports?.run(id === undefined ? undefined : ids.map(node => this.scope.prefix + node));
    for (const n of ids) this.refreshStrip(n);
  }
}

export const runtime = new Runtime();

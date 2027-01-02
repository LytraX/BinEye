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
 *   with `engine-gone` are asked again. Once two engines ended at the same work, the client keeps
 *   what is asked and starts no other, and a notice says so (`problem: failing`), until an edit, a
 *   Run, a Cancel or the notice's button.
 */
import i18n from 'i18next';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import type { BmClientEvent, BmInputValue, BmRequest } from '@shared/tools/bitsmixer/client/types';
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
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useSecrets } from '@/bitsmixer/stores/secrets';
import { repliesKept, useReplies } from '@/bitsmixer/stores/replies';
import { numbersKey, useLinkedValues } from '@/bitsmixer/stores/linked-values';
import { ReportRuntime } from './report-runtime';
import { reportViewGraphKey } from '@shared/tools/bitsmixer/projection/report-view-options';
import {
  coveredIn,
  isAboutNodes,
  useEngineStore,
  type Covered,
} from '@/bitsmixer/stores/engine-store';
import {
  DIFF_PATCH,
  type BmEdge,
  type BmSheet,
  type BmUiNode,
} from '@shared/tools/bitsmixer/projection/sheet';
import {
  TEMPLATE_OP,
  templatePortId,
  templateRules,
} from '@shared/tools/bitsmixer/projection/template';
import { missingInput, setInstanceFacts, wireIsEmpty } from '@/bitsmixer/stores/ports';
import { firstOutputPort, outputTypeOf, shownOutputPort } from '@shared/tools/bitsmixer/edit/wires';
import { engineClient, isEngineOffline } from './engine-client';
import { isVSCode } from '@utils/system';
import { FramePace } from './frame-pace';
import { editNode, GraphSync } from './graph-sync';
import {
  treeDetectId,
  templateDetectId,
  hiddenOwner,
  isHiddenNode,
  isPinNode,
  isImagePixelsNode,
  isRecordJsonNode,
  isReplyPartNode,
  isVariableTextNode,
} from '@shared/tools/bitsmixer/projection/hidden-ids';
import { checkGraphsOf, engineEndOf, wireSource } from './graph-glue';
import { coversOfNode } from '@/bitsmixer/features/secrets/covers';
import {
  chainInputHasValue,
  chainPromotedEmpty,
  engineScope,
  positionCommitInProgress,
  setWireSource,
  useOpenChain,
  type EngineScope,
} from '@/bitsmixer/stores/open-chain';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { setChainTitleOfDiagnostic, setWireEndOfDiagnostic } from '@shared/tools/bitsmixer/ops';
import { wireEndText } from '@shared/tools/bitsmixer/wire-end-text';
import { chainDiagnosticTitle } from '@shared/tools/bitsmixer/chain-path';
import { linkedNumbers, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import type {
  BmChain,
  BmErrorInfo,
  BmGraph,
  BmNodeStatus,
  BmWire,
} from '@shared/tools/bitsmixer/client/types';
import { converterReceiver, isConverterNode } from '@shared/tools/bitsmixer/projection/converters';
import { isCheckStripNode, summaryId } from '@shared/tools/bitsmixer/projection/check';
import { diffPatchOwner, isDiffPickNode } from '@shared/tools/bitsmixer/projection/diff';
import { isProbeNode } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { ValueAsks } from './value-asks';
import { valueKeys, windowValueKey } from './value-keys';
import { errorText } from '@shared/tools/bitsmixer/ops';
import { reportStartFailure } from '@ui/start-loader/start-status';
import { linkReadFailed } from './link-read';
import { clearGoneDiffs, shownNodes, withDiffStatuses } from './diff-status';
import { HEAD_BYTES, STRIP_PRIORITY, STRIP_WINDOW } from './strip-sizes';
import { isWorking, cancellations, workingCancelled } from './cancellations';
import { cancellationKeys, downstreamOf, levelKey, scopeGraph } from './scope-graph';
import { keptResults } from './kept-results';
import { prefixProbe, withProbes, type ReportProbe } from './probes';
import {
  engineEnd,
  enginePath,
  scopedClient,
  shownErrorNode,
  shownStatus,
  type ScopedOptions,
} from './scoped-client';

setWireSource(wireSource);
setChainTitleOfDiagnostic((id, definition) =>
  chainDiagnosticTitle(engineScope().sheet, id, definition)
);
setWireEndOfDiagnostic((end, node, definition) => {
  const { sheet, prefix } = engineScope();
  const at = node === undefined ? undefined : enginePath(prefix, node);
  return wireEndText(sheet, end, at, nodeTitle, definition);
});
// What a Chain input feeds inside an instance says "no input" when its port has neither a wire
// nor a default
setInstanceFacts({ boundary: chainInputHasValue, promoted: chainPromotedEmpty });

/** The port a node's strip asks for: undefined for an op's own first output */
function stripPort(sheet: BmSheet, node: BmUiNode | undefined): string | undefined {
  if (node?.kind !== 'op' && node?.kind !== 'chain') return undefined;
  const shown = shownOutputPort(sheet, node);
  return node.kind === 'op' && shown === firstOutputPort(node) ? undefined : shown;
}

/** Whether this hidden op is a Diff's patch with a wire from it */
function patchWired(sheet: BmSheet, id: string): boolean {
  const diff = diffPatchOwner(id);
  return diff !== null && sheet.edges.some(e => e.from.node === diff && e.from.port === DIFF_PATCH);
}

/**
 * Strips' answers shown in one turn (`inTurn`): so few that a turn's render is short, and so many
 * that a large sheet has few turns, as React takes more than 50 renders in a row, each with its
 * effects' updates still to render, for an endless loop and throws
 */
const ANSWERS_A_TURN = 25;

type FailingEvent = Extract<BmClientEvent, { type: 'failing' }>;

interface Trying {
  nodes: ReadonlySet<string>;
  failing: FailingEvent | null;
  answers: (() => void)[];
}

/** What a strip says of the node that ends each engine */
const STOPS_ENGINE = 'nodes.stopsEngine';

/** How long a *Try again* is seen at least, in ms */
const TRYING_MS = 500;

class Runtime {
  private started = false;
  private sync: GraphSync | null = null;
  private client: BmClient | null = null;
  /** The scoped clients, by their options: what a client has read is shared with its askers alone */
  private readonly scoped = new Map<string, BmClient>();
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
  private innerStatusRun: Promise<void> | null = null;
  private innerStatusAgain = false;
  /** Strips' answers waiting for the next turn (`inTurn`); null when none came just now */
  private answers: (() => boolean)[] | null = null;
  private strips = new Map<string, BmRequest>();
  private readonly asks = new ValueAsks();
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

  /** Whether something of the sheet shown is still to come: its graph's load, a run, a result */
  get working(): boolean {
    const { problem, status } = useEngineStore.getState();
    if (problem && !isAboutNodes(problem)) return false;
    if (!this.sync?.current || this.sync.syncing) return true;
    if ([...this.strips.keys()].some(id => !this.stopped.has(id))) return true;
    return Object.values(status).some(({ state }) => state === 'running' || state === 'waiting');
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
            true,
            () => !!this.sync?.settled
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

  /**
   * Resolves once the engine has the sheet as it is now and the page knows what is covered of it, for
   * who has the host read a value there
   */
  async whenSynced(signal: AbortSignal): Promise<void> {
    this.start();
    await new Promise<void>((resolve, reject) => {
      const look = () => {
        const { problem } = useEngineStore.getState();
        if (signal.aborted || (problem && !isAboutNodes(problem))) reject(new Error('no engine'));
        else if (this.sync?.settled) resolve();
        else return;
        off();
        signal.removeEventListener('abort', look);
      };
      const off = this.onSyncChange(look);
      signal.addEventListener('abort', look);
      look();
    });
    await (this.scope.prefix ? this.innerStatus() : this.tabStatus());
  }

  /** The graph the engine settled on, by its number: another one after any edit since. Null: not settled */
  get settledAs(): number | null {
    return this.sync?.settled ? (this.client?.generation ?? null) : null;
  }

  /** What the engine covers on the tab's own sheet, also while a chain on it is open */
  async coveredOnTab(): Promise<Covered> {
    const { nodes } = await (await this.rawClient()).status();
    return coveredIn(nodes);
  }

  /** Whether the engine refused the input's last value, and so has an older one or none */
  isInputRefused(node: string): boolean {
    return !!this.sync?.inputRefused(node, () => true);
  }

  private cancelledByLevel = new Map<string, Record<string, string>>();
  /** The nodes shown that were cancelled by their own ring, not by one before them */
  private readonly pressed = new Set<string>();
  /** The same of the levels left */
  private readonly pressedByLevel = new Map<string, string[]>();

  /**
   * The cancellations as the rule has them (cancellations.ts), after any change of them or of the
   * graph: the one place where a view's follows what it reads
   */
  private settleCancelled(): void {
    const store = useEngineStore.getState();
    const { cancelled } = store;
    for (const id of this.pressed) if (!cancelled[id]) this.pressed.delete(id);
    const nodes = this.engineNodes();
    if (!nodes || !Object.keys(cancelled).length) return;
    this.endCancelledRuns();
    const now = cancellations(cancelled, this.pressed, currentSheet(), {
      nodes,
      wires: this.engineWires(),
    });
    const on = Object.keys(now).filter(id => !cancelled[id]);
    const off = Object.keys(cancelled).filter(id => !now[id]);
    if (!on.length && !off.length) return;
    store.atOnce(() => {
      if (on.length) store.setCancelled(on, true);
      if (off.length) store.setCancelled(off, false);
    });
    for (const id of on) this.strips.get(id)?.cancel();
  }

  /** A cancelled node that worked for one behind it stops showing its run once that one is over */
  private endCancelledRuns(): void {
    const store = useEngineStore.getState();
    const { cancelled, status } = store;
    const shown = Object.keys(cancelled).filter(id => isWorking(status[id]));
    if (!shown.length) return;
    const working = workingCancelled(cancelled, id => status[id], this.engineWires());
    store.endRuns(
      shown.filter(id => !working.has(id)),
      'cancelled'
    );
  }

  /** The nodes that `change` takes from the cancelled ones, those that follow them too */
  private freed(change: () => void): string[] {
    const before = useEngineStore.getState().cancelled;
    change();
    const after = useEngineStore.getState().cancelled;
    return Object.keys(before).filter(id => !after[id]);
  }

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
    useEngineStore.subscribe(({ cancelled }, before) => {
      if (cancelled === before.cancelled) return;
      this.settleCancelled();
      // Changed by the line above: this ran for that change already
      if (useEngineStore.getState().cancelled === cancelled) this.asks.cancels(cancelled);
    });
    const reports = (this.reports = new ReportRuntime(
      () => this.rawClient(),
      () => this.reportsChanged?.(),
      false,
      () => !!this.sync?.settled
    ));
    const pace = new FramePace(path => {
      const { prefix } = this.scope;
      if (!path.startsWith(prefix)) return false;
      const id = path.slice(prefix.length);
      const state = useEngineStore.getState().status[id]?.state;
      return this.strips.has(id) || state === 'running' || state === 'waiting';
    });
    this.sync = new GraphSync(() => this.rawClient(), {
      hold: (edits, sent) => pace.hold(edits, sent),
      sending: graph => this.asks.engineGets(graph),
      synced: () => {
        pace.told();
        const store = useEngineStore.getState();
        if (store.problem?.kind === 'load') store.setProblem(null);
        for (const check of [...this.sentWaiters]) check();
        this.syncChanged();
        this.refreshSynced();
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
        reports.synced();
        for (const probe of this.probes.values()) probe.runtime?.synced();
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
        if (this.refreshWanted || this.asks.ended.size) this.refreshAll();
        this.syncChanged();
      },
      late: () => {
        const store = useEngineStore.getState();
        const keys = this.keysToCome();
        const old = Object.entries(store.results).filter(
          ([id, { key }]) => key !== undefined && key !== keys[id]
        );
        if (!old.length) return;
        store.ageOld(old.map(([id]) => id));
        // The change may be taken back before the engine has it: then no sync asks for them again
        this.refreshWanted = true;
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
      let resumed: string[] = [];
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
        // A monitor has no key of its own: it follows the hidden nodes that work for it
        const rekeyed = Object.keys(engine.cancelled).filter(id => before[id] !== after[id]);
        const owners = new Set(rekeyed.map(hiddenOwner));
        const clear = Object.keys(engine.cancelled).filter(
          id => owners.has(id) || before[id] !== after[id]
        );
        if (clear.length)
          resumed = this.freed(() => engine.setCancelled(clear, false)).map(
            id => this.scope.prefix + id
          );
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
        // The graph is the same, the shown sheet's nodes aren't (a node added inside). One change of
        // a definition comes here more than once, and would ask again for what is about to go
        if (this.sync?.syncing) this.refreshWanted = true;
        else this.refreshSynced();
      }
      // After `update`: until it has the new graph, the sync says that the engine has the one wanted,
      // and the slots would be read from the graph before
      if (resumed.length) reports.run(resumed);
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
            this.pressedByLevel.set(levelKey(previous), [...this.pressed]);
          }
        } else {
          this.cancelledByLevel.clear();
          this.pressedByLevel.clear();
          if (tab.activeId !== activeTab) reports.forgetStops();
        }
        activeTab = tab.activeId;
        documentLoad = tab.documentLoad;
        this.forgetNodes();
        const level = levelKey(this.scope);
        const parked = this.cancelledByLevel.get(level);
        this.cancelledByLevel.delete(level);
        const pressed = this.pressedByLevel.get(level) ?? [];
        this.pressedByLevel.delete(level);
        lastWork = scopeGraph(this.scope, false);
        if (parked) {
          const keys = cancellationKeys(lastWork, this.scope.prefix);
          const ids = Object.keys(parked).filter(id => parked[id] === keys[id]);
          // A Diff has no key: it's still cancelled while a hidden node of it is
          const own = pressed.filter(id => ids.some(at => at === id || hiddenOwner(at) === id));
          for (const id of own) if (!ids.includes(id)) ids.push(id);
          const engine = useEngineStore.getState();
          engine.mergeStatus(
            Object.fromEntries(ids.map(id => [id, { state: 'cancelled' }])),
            engine.generation
          );
          for (const id of own) this.pressed.add(id);
          if (ids.length) engine.setCancelled(ids, true);
        }
        const sameGraph = JSON.stringify(graph) === JSON.stringify(lastGraph);
        // A definition opened from an instance: the engine keeps the same graph, its values
        // are read under the instance's path
        if (sameGraph) {
          reports.synced();
          this.refreshSynced();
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
        current.chains === last.chains &&
        current.variables === last.variables
      )
        return;
      const previous = last;
      last = current;
      if (
        positionCommitInProgress() ||
        (last.edges === previous.edges &&
          last.chains === previous.chains &&
          last.variables === previous.variables &&
          movedPositionsOnly(last.nodes, previous.nodes))
      )
        return;
      // Report edits only change the base graph when they change its wires or hidden view ops.
      if (
        last.edges === previous.edges &&
        last.chains === previous.chains &&
        last.variables === previous.variables &&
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
      const results = Object.keys(useEngineStore.getState().results);
      const kept = keptResults(last.nodes, results);
      useEngineStore.getState().prune(kept);
      // A node deleted and put back before its delete was sent changes nothing in the engine
      if (results.some(id => !kept.has(id))) this.refreshWanted = true;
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
    let patches = usePinDrafts.getState().patches;
    usePinDrafts.subscribe(state => {
      if (
        state.drafts === drafts &&
        state.probes === probes &&
        state.queries === queries &&
        state.completes === completes &&
        state.steps === steps &&
        state.detected === detected &&
        state.patches === patches
      ) {
        return;
      }
      drafts = state.drafts;
      probes = state.probes;
      queries = state.queries;
      completes = state.completes;
      steps = state.steps;
      detected = state.detected;
      patches = state.patches;
      changed();
    });
    let sources = useSourceStore.getState().sources;
    useSourceStore.subscribe(state => {
      if (state.sources === sources) return;
      sources = state.sources;
      changed();
    });
    useSecrets.subscribe((state, prev) => {
      if (state.values !== prev.values) changed();
    });
    useReplies.subscribe((state, prev) => {
      if (repliesKept(state) !== repliesKept(prev)) changed();
    });
    // Also under a definition shown: the tab's sheet feeds it
    useLinkedValues.subscribe((state, prev) => {
      const linked = linkedNumbers();
      if (numbersKey(linked, state) !== numbersKey(linked, prev)) changed();
    });
  }

  /**
   * The client, started at the first need, its node ids the shown sheet's (inside a definition
   * opened from an instance, the engine's under its path). A view gives the secrets it shows by
   * `useViewClient`
   */
  async ensureClient(options: ScopedOptions = {}): Promise<BmClient> {
    const client = await this.rawClient();
    const key = JSON.stringify([!!options.now, options.shown ?? []]);
    let scoped = this.scoped.get(key);
    if (!scoped) {
      scoped = scopedClient(client, () => this.scope.prefix, this.asks, options);
      this.scoped.set(key, scoped);
    }
    return scoped;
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
    this.asks.leaves();
    this.asks.pageHas(null);
    this.keyed.clear();
    for (const r of this.strips.values()) r.cancel();
    this.strips.clear();
    this.stopped.clear();
    this.treeDetections.clear();
    for (const t of this.retryTimers.values()) clearTimeout(t);
    this.retryTimers.clear();
    this.sizeAsked.clear();
    useEngineStore.getState().forgetNodes();
  }

  /**
   * What the graph that just landed gives is asked for. With a secret in it, what is covered is
   * known first: a view would ask for a covered value, and say that it was refused
   */
  private refreshSynced(): void {
    const graph = this.sync?.engineGraph;
    const hasSecret = Object.values(graph?.nodes ?? {}).some(n => n.type === 'input' && n.secret);
    if (!hasSecret) {
      useEngineStore.getState().setCovered({}, true);
      this.refreshAll();
      return;
    }
    const statuses = this.scope.prefix ? this.innerStatus() : this.tabStatus();
    void statuses.then(() => {
      if (this.sync?.syncing) this.refreshWanted = true;
      else this.refreshAll();
    });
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
      useEngineStore.getState().setCovered(r.nodes, true);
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
    const working = workingCancelled(
      engine.cancelled,
      id => nodes[id] ?? engine.status[id],
      this.engineWires()
    );
    const resumed = this.freed(() => engine.mergeStatus(nodes, generation, working));
    this.endCancelledRuns();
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
      store.setCovered(e.nodes);
      this.mergeStatus(e.nodes, e.generation);
      for (const [id, s] of Object.entries(e.nodes)) {
        const result = useEngineStore.getState().results[id];
        // A value whose size wasn't known has finished: ask its strip again for the size. A
        // cancelled one's has been asked for just now
        if (
          (s.state === 'done' || s.state === 'cut') &&
          before[id]?.state !== s.state &&
          result?.size === null &&
          result.state !== 'cancelled'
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
    } else if (e.type === 'failing') {
      if (this.trying) this.trying.failing = e;
      else this.sayFailing(e);
    } else if (e.type === 'restart') {
      // The keys are still the graph's if they were before. If an edit was on its way they aren't,
      // and the new count could reach the old number by chance: 0 is no graph's
      store.setSynced(store.synced === e.before ? e.generation : 0);
    }
  }

  private sayFailing(e: FailingEvent): void {
    const store = useEngineStore.getState();
    if (e.failing) {
      const reason = e.reason ?? 'crash';
      store.setProblem({ kind: 'failing', reason, nodes: e.nodes, graph: e.graph });
      // Never started at all: the start's loader says so, with Retry
      if (e.graph) reportStartFailure(`the engine stopped: ${reason}`);
    } else if (store.problem?.kind === 'failing') store.setProblem(null);
    store.atOnce(() => {
      for (const id of new Set([...this.strips.keys(), ...this.stopped])) this.sayStopped(id);
    });
    this.syncChanged();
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
   * An input node's value as the engine has it (the last edit it accepted), or null. For the value
   * a window is of, see `inputUnder`
   */
  engineInput(id: string): BmInputValue | null {
    const n = this.engineNodes()?.[id];
    return n && n.type === 'input' ? n.value : null;
  }

  /** Each shown input node's value under the key the engine store has for the node */
  private keyed = new Map<string, { key: string; value: BmInputValue }>();

  /** The value an input node has under this key (`EngineState.keys`): a window's, asked under it */
  inputUnder(id: string, key: string | undefined): BmInputValue | null {
    const known = this.keyed.get(id);
    return known !== undefined && known.key === key ? known.value : null;
  }

  /** Gives the engine store the keys of the graph that the engine has */
  private setKeys(keys: Record<string, string>): void {
    this.keyed.clear();
    for (const [id, node] of Object.entries(this.engineNodes() ?? {}))
      if (node.type === 'input' && keys[id] !== undefined)
        this.keyed.set(id, { key: keys[id], value: node.value });
    useEngineStore.getState().setKeys(keys);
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

  /** The wires between those nodes */
  private engineWires(): readonly BmWire[] {
    const graph = this.sync?.engineGraph;
    const { prefix, inner } = this.scope;
    if (!graph || !prefix) return graph?.wires ?? [];
    if (!inner) return [];
    const chain = graph.chains?.[inner.hash] ?? useSheetStore.getState().chains?.graph[inner.hash];
    return chain?.wires ?? [];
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

  /** The shown nodes' statuses inside an instance, asked by their paths; done once they're merged */
  private async innerStatus(): Promise<void> {
    if (this.innerStatusRun) this.innerStatusAgain = true;
    else
      this.innerStatusRun = this.askInnerStatus().finally(() => {
        this.innerStatusRun = null;
      });
    return this.innerStatusRun;
  }

  private async askInnerStatus(): Promise<void> {
    if (!this.scope.prefix || !this.client) return;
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
        useEngineStore.getState().setCovered(nodes, true);
        this.mergeStatus(nodes, r.generation);
        // A value whose size wasn't known has finished: its strip is asked again for the size
        for (const [id, st] of Object.entries(nodes)) {
          const result = useEngineStore.getState().results[id];
          if (
            (st.state === 'done' || st.state === 'cut') &&
            before[id]?.state !== st.state &&
            result?.size === null &&
            result.state !== 'cancelled'
          )
            this.refreshStrip(id);
        }
        this.watchStats(Object.values(nodes).some(st => st.state === 'running'));
      } while (this.innerStatusAgain);
    } catch (error) {
      console.warn('BitsMixer: the inner statuses failed', error);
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

  private toCome: { graph: BmGraph; keys: Record<string, string> } | null = null;

  /** The shown nodes' value keys as they'll be once the engine has the sheet just shown */
  keysToCome(): Record<string, string> {
    const graph = this.graph;
    if (!graph) return {};
    if (this.toCome?.graph !== graph) this.toCome = { graph, keys: this.scopedKeys(graph) };
    return this.toCome.keys;
  }

  /** Something shown is to be asked again though the next sync may have nothing to send */
  private refreshWanted = false;

  refreshAll(): void {
    const graph = this.sync?.engineGraph;
    const nodes = this.engineNodes();
    if (!graph || !nodes) return;
    this.refreshWanted = false;
    // Before anything is asked: a view just wired to a cancelled node waits as the others do
    this.settleCancelled();
    // A view's hidden ops that left the graph while they ran: no message says that they stopped
    const store = useEngineStore.getState();
    store.clearStatus(Object.keys(store.status).filter(id => isHiddenNode(id) && !nodes[id]));
    // The keys first: what reads a node's value asks again only when its key changed
    const keys = this.scopedKeys(graph);
    const back = new Set(
      [...this.asks.ended].filter(id => keys[id] && keys[id] === store.keys[id])
    );
    this.asks.pageHas(graph, back);
    if (back.size) {
      // Changed and changed back between two syncs: the page has to see that the key was gone, or
      // a read that ended as stale meanwhile isn't asked again. React renders it in a microtask
      // before this one
      for (const id of back) delete keys[id];
      this.setKeys(keys);
      queueMicrotask(() => this.refreshAll());
      return;
    }
    this.setKeys(keys);
    // The engine still doesn't have the change that made them old
    const toCome = this.keysToCome();
    store.ageOld(Object.keys(store.aged).filter(id => store.results[id]?.key !== toCome[id]));
    if (this.client) useEngineStore.getState().setSynced(this.client.generation);
    this.detectTreeBytes();
    this.sizeAsked.clear();
    // One change of the store for all the strips that empty, as everything after a deleted node's
    store.atOnce(() => {
      for (const id of Object.keys(nodes)) this.refreshStrip(id);
      // Strips of nodes no longer in the engine (a file node without its file) go
      for (const id of Object.keys(store.results)) if (!nodes[id]) store.setResult(id, null);
    });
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
      if (wireIsEmpty(sheet, edge.to)) return;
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
      const request = this.asks.ask(id, id, 'content', value =>
        client.request(id, 'content', 0, 4, {
          priority: STRIP_PRIORITY,
          value,
          ...stepOptions(id),
        })
      );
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
            // Ended for an edit under way: asked again once that one is synced
            if (error.code === 'stale' && this.client === client && !this.asks.ended.has(id))
              this.detectTreeBytes();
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

  /**
   * One strip's answer at once, those close behind it a portion a turn, each portion one change of
   * the store: a change goes past everything the sheet shows, whatever it changes
   */
  private inTurn(id: string, asked: BmRequest, show: () => void): void {
    const answer = () => {
      if (this.strips.get(id) !== asked) return false;
      this.strips.delete(id);
      show();
      return true;
    };
    if (this.answers) {
      this.answers.push(answer);
      return;
    }
    const next = () => {
      const waiting = this.answers ?? [];
      let shown = 0;
      let taken = 0;
      useEngineStore.getState().atOnce(() => {
        // Another request for the same strip since: its answer isn't wanted, and costs nothing
        while (shown < ANSWERS_A_TURN && taken < waiting.length) {
          try {
            if (waiting[taken++]()) shown++;
          } catch (error) {
            console.error('BitsMixer: a result failed', error);
          }
        }
      });
      this.answers = shown ? waiting.slice(taken) : null;
      // A timer, not a microtask: the page paints and takes keys between two turns
      if (shown) setTimeout(next, 0);
    };
    this.answers = [];
    setTimeout(next, 0);
    answer();
  }

  /** Whether a check passed, a row or all of them: that is said also of covered values */
  private isCheckResult(id: string): boolean {
    if (!isCheckStripNode(id) || !useEngineStore.getState().covered[id]) return false;
    const check = hiddenOwner(id);
    const rows = checkGraphsOf(currentSheet()).get(check)?.rows.values() ?? [];
    return id === summaryId(check) || [...rows].some(ends => ends.final === id);
  }

  refreshStrip(id: string): void {
    const client = this.client;
    if (!client || useEngineStore.getState().cancelled[id]) return;
    if (!this.engineNodes()?.[id]) return;
    // A hidden node (a text monitor's line index) has no strip: its monitor asks what it needs.
    // A pin's has one: its row shows it, and downstream waits on it. So does a Text
    // view's item of a list: the view learns the item's size from it
    // A Check monitor's rows: the ops whose values its words read, and its summary
    // A Diff monitor's outputs: a view wired to one waits for it. Its patch only while one is, as
    // asking makes the whole patch
    // A record's JSON: a Text view shows it, and learns its size from its strip. An image's rows,
    // for a Hex view
    // A wire's converter: its chip shows its state and error, its port the value
    if (
      isHiddenNode(id) &&
      !isPinNode(id) &&
      !id.endsWith('~item') &&
      !isCheckStripNode(id) &&
      !isDiffPickNode(id) &&
      !patchWired(currentSheet(), id) &&
      !isRecordJsonNode(id) &&
      !isImagePixelsNode(id) &&
      !isReplyPartNode(id) &&
      !isVariableTextNode(id) &&
      !isConverterNode(id)
    )
      return;
    // An input without a value: the strip says so, and nothing is asked (the engine would give
    // an empty value)
    // A converter's: its wire's start's
    const conv = converterReceiver(id);
    const sheetNow = currentSheet();
    if (conv ? wireIsEmpty(sheetNow, conv) : missingInput(sheetNow, id) !== null) {
      this.strips.get(id)?.cancel();
      this.strips.delete(id);
      useEngineStore.getState().setResult(id, null);
      return;
    }
    this.strips.get(id)?.cancel();
    clearTimeout(this.retryTimers.get(id));
    const node = sheetNow.nodes.find(n => n.id === id);
    const chain = node?.kind === 'chain';
    const first = node?.kind === 'op' || chain ? shownOutputPort(sheetNow, node) : 'out';
    if (chain && !first) return;
    const format =
      !!node && !!first && outputTypeOf(sheetNow, { node: id, port: first }) === 'bytes';
    const end = engineEnd(this.scope.prefix, id, stripPort(sheetNow, node));
    const r = this.asks.ask(id, end.node, end.port, value =>
      client.request(end.node, end.port, 0, STRIP_WINDOW, {
        priority: STRIP_PRIORITY,
        value,
        // A covered node works as any other: its strip says that it did, or its error
        runCovered: true,
        shown: this.isCheckResult(id) ? coversOfNode(id) : undefined,
        ...(format ? { format: true } : {}),
        ...stepOptions(end.node),
      })
    );
    const key = useEngineStore.getState().keys[id];
    this.strips.set(id, r);
    this.sayStopped(id);
    r.result.then(
      async w => {
        if (isVSCode && this.strips.get(id) === r && (w.state === 'done' || w.state === 'cut')) {
          // The worker reads a private copy. Check the original through the extension before
          // showing a finished result, even if its editor never lost focus.
          await import('@/bitsmixer/features/document/links')
            .then(({ checkLinksAfterRun }) => checkLinksAfterRun())
            .catch(error => console.warn('BitsMixer: linked file check failed', error));
        }
        const show = () => {
          if (isVSCode && missingInput(currentSheet(), id) !== null) return;
          this.stopped.delete(id);
          const store = useEngineStore.getState();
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
        };
        this.afterTrying(id, () => this.inTurn(id, r, show));
      },
      (error: unknown) => {
        const show = () => this.inTurn(id, r, () => this.onStripError(id, key, error));
        if (isRetryable(error)) show();
        else this.afterTrying(id, show);
      }
    );
  }

  private setError(id: string, key: string | undefined, error: BmErrorInfo): void {
    useEngineStore.getState().setResult(id, {
      head: new Uint8Array(0),
      size: null,
      known: 0,
      state: 'error',
      error,
      ...(key !== undefined ? { key } : {}),
    });
  }

  /**
   * Why an output of a shown node has no value while something ends each engine: it does, or a node it's
   * worked out from does. `port` undefined: its first. `isAll`: any part of it, else its start, which is
   * all that a strip has
   */
  stopOf(id: string, port?: string, isAll = false): BmErrorInfo | null {
    if (!this.client?.failing || this.trying) return null;
    const sheet = currentSheet();
    const node = sheet.nodes.find(n => n.id === id);
    const end = engineEnd(this.scope.prefix, id, port ?? stripPort(sheet, node));
    const culprit = this.client.culpritOf(end.node, end.port, isAll);
    if (!culprit) return null;
    return { key: STOPS_ENGINE, values: {}, node: shownErrorNode(this.scope.prefix, culprit) };
  }

  /** The strips that say so in place of a result: they are still asked for, and wait */
  private readonly stopped = new Set<string>();

  private sayStopped(id: string): void {
    const store = useEngineStore.getState();
    const error = this.stopOf(id);
    if (error) {
      this.stopped.add(id);
      // An error of the node's last run would be shown before this one
      store.clearStatus([id]);
      this.setError(id, store.keys[id], error);
    } else if (this.stopped.delete(id)) store.setResult(id, null);
  }

  private onStripError(id: string, key: string | undefined, error: unknown): void {
    const store = useEngineStore.getState();
    if (!(error instanceof BmError)) {
      console.error('BitsMixer: a result failed', error);
      return;
    }
    switch (error.code) {
      case 'stale':
        // An edit made it stale, and the sync after it asks again. Or the node ran as one job with
        // a node after it that failed, which gives up the values before it: nothing else asks
        if (this.asks.ended.has(id)) return;
        this.retryTimers.set(
          id,
          setTimeout(() => this.refreshStrip(id), 20)
        );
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
        // the error below, so the icon shows the refusal, not the spinner. A covered value's start
        // can be there while the rest of it is still made
        if (error.state !== 'running' && error.state !== 'waiting') store.endRuns([id]);
        this.stopped.delete(id);
        this.setError(id, key, {
          key: error.key ?? 'engine.errors.ioError',
          values: error.values ?? {},
          node: shownErrorNode(this.scope.prefix, error.node),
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

  /** These nodes and the hidden ones that work for them: a Check monitor's rows, a Tree's pins */
  private withHidden(ids: string[]): string[] {
    const own = new Set(ids);
    const hidden = Object.keys(this.engineNodes() ?? {}).filter(
      id => !own.has(id) && own.has(hiddenOwner(id))
    );
    return [...ids, ...hidden];
  }

  /** Cancel (4.5): this node and what waits on it */
  cancel(id: string): void {
    const reach = this.withHidden([id, ...downstreamOf(currentSheet(), id)]);
    this.pressed.add(id);
    useEngineStore.getState().setCancelled(reach, true);
    // Without what doesn't read a cancelled node, as another row of a Check
    const { cancelled } = useEngineStore.getState();
    const ids = reach.filter(node => cancelled[node]);
    // A Report's slots stop by what each of them reads: another one may have its value still to come
    const reports = new Set(
      currentSheet().nodes.flatMap(n => (n.kind === 'monitor.report' ? [n.id] : []))
    );
    this.reports?.cancel(ids.filter(n => !reports.has(n)).map(n => this.scope.prefix + n));
    // Cancel ends the run on the page at once: nothing spins, even when the engine's answer never
    // comes (its worker terminated)
    useEngineStore.getState().endRuns(ids, 'cancelled');
    for (const n of ids) {
      this.strips.get(n)?.cancel();
      // What reads a hidden node past the shown sheet's client, as a report does
      if (isHiddenNode(n)) this.client?.cancelReads(this.scope.prefix + n);
      // Inside an instance, every shown node's requests are its path's
      if (this.scope.prefix || this.engineNodes()?.[n]?.type === 'chain') {
        void this.client?.cancelNode(this.scope.prefix + n).catch(error => {
          console.warn('BitsMixer: could not cancel the chain requests', error);
        });
      }
    }
    this.client?.enforceCancels();
    this.goOn();
  }

  /** What waits since the engine stopped twice in a row is tried again: the user did something */
  private goOn(): void {
    if (!this.client?.failing) return;
    this.client.resume();
    this.sync?.retry();
  }

  /** While a *Try again* is seen: the nodes that say so, and what comes of it meanwhile */
  private trying: Trying | null = null;

  private afterTrying(id: string, show: () => void): void {
    if (this.trying?.nodes.has(id)) this.trying.answers.push(show);
    else show();
  }

  /** The user's *Try again*: seen for a moment, however soon the engine ends again */
  tryAgain(): void {
    if (this.trying || !this.client?.failing) return;
    const nodes = new Set(this.stopped);
    this.client.tryAgain();
    const trying: Trying = { nodes, failing: null, answers: [] };
    this.trying = trying;
    setTimeout(() => {
      this.trying = null;
      if (trying.failing) this.sayFailing(trying.failing);
      for (const show of trying.answers) show();
    }, TRYING_MS);
    this.sync?.retry();
    this.refreshAll();
  }

  /** Run after a cancel: this node and what waits on it */
  run(id?: string): void {
    this.goOn();
    const ids =
      id === undefined
        ? Object.keys(useEngineStore.getState().cancelled)
        : this.withHidden([id, ...downstreamOf(currentSheet(), id)]);
    const level = levelKey(this.scope);
    if (id === undefined) this.cancelledByLevel.clear();
    for (const n of ids) {
      for (const parked of this.cancelledByLevel.keys()) {
        if (parked.startsWith(`${level}${n}/`)) this.cancelledByLevel.delete(parked);
      }
    }
    const more = this.freed(() => useEngineStore.getState().setCancelled(ids, false));
    const all = [...new Set([...ids, ...more])];
    this.reports?.run(id === undefined ? undefined : all.map(node => this.scope.prefix + node));
    for (const n of all) this.refreshStrip(n);
  }
}

export const runtime = new Runtime();

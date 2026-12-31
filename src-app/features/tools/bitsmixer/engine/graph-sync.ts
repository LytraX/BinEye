/**
 * Keeps the engine's graph in step with the sheet (UI.md, "The glue"): `client.load` once, then
 * every change as edits, never a reload per change. A change's edits go as one command
 * (`client.editAll`), so nothing is ever run on the graph between two of them; changes made
 * meanwhile are folded into the next diff, so a burst of typing sends the edits that still matter,
 * not one per keystroke.
 *
 * What the engine has is kept as `sent`: the graph after every edit it accepted. When it refuses a
 * batch (it shouldn't: the sheet checks types and loops first), the edits go one by one, so the bad
 * one costs only itself: it leaves `sent` as it was and is logged. A sheet's edit is sent again
 * after the next batch, on its own (the sheet may have fixed what it was about: a node a refused
 * wire comes from); a probe's edit only once the probe changes it.
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import type { BmEdit, BmGraph, BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { isProbeNode } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { OLD_RESULT_MS } from '@/bitsmixer/stores/old-results';
import { applyEdits, diffGraphs } from './graph-glue';

/** The node or chain an edit is about */
function editTarget(edit: BmEdit): { node: string } | { chain: string } {
  if ('setParam' in edit) return { node: edit.setParam.node };
  if ('resetParam' in edit) return { node: edit.resetParam.node };
  if ('connect' in edit) return { node: edit.connect.to.split('.')[0] };
  if ('disconnect' in edit) return { node: edit.disconnect.to.split('.')[0] };
  if ('addNode' in edit) return { node: edit.addNode.id };
  if ('removeNode' in edit) return { node: edit.removeNode };
  if ('setBypass' in edit) return { node: edit.setBypass.node };
  if ('setLimits' in edit) return { node: edit.setLimits.node };
  if ('setInput' in edit) return { node: edit.setInput.node };
  if ('setRepeat' in edit) return { node: edit.setRepeat.node };
  if ('setChain' in edit) return { chain: edit.setChain.hash };
  if ('dropChain' in edit) return { chain: edit.dropChain };
  return { node: edit.setNodeChain.node };
}

/** The node an edit is about, or null for a chain's */
export function editNode(edit: BmEdit): string | null {
  const target = editTarget(edit);
  return 'node' in target ? target.node : null;
}

/** The input node an edit sets and the value it sets (`setInput`, or an input node added) */
function inputOf(edit: BmEdit): { node: string; value: BmInputValue } | null {
  if ('setInput' in edit) return { node: edit.setInput.node, value: edit.setInput.value };
  if ('addNode' in edit && edit.addNode.type === 'input')
    return { node: edit.addNode.id, value: edit.addNode.value };
  return null;
}

/**
 * A probe's edit: about a node by a probe's id, or a chain only probes contributed. A chain set is
 * the probe's when the sheet's graph of the batch doesn't have it; a chain dropped, when it came
 * from a probe and never from the sheet (a drop the sheet's change made stays the sheet's, however
 * often it's refused)
 */
function isProbeEdit(edit: BmEdit, sheet: BmGraph, probeChains: ReadonlySet<string>): boolean {
  const target = editTarget(edit);
  if ('node' in target) return isProbeNode(target.node);
  return 'dropChain' in edit ? probeChains.has(target.chain) : !sheet.chains?.[target.chain];
}

/** The error of an edit or a load the engine refused; anything else is thrown on */
function refusal(error: unknown): BmError {
  if (error instanceof BmError && (error.code === 'refused' || error.code === 'bad-command'))
    return error;
  throw error;
}

export interface GraphSyncListener {
  /**
   * The engine is about to be sent this graph; again the one it has when it refused it. Until
   * `synced`, a request can meet either
   */
  sending?(graph: BmGraph | null): void;
  /** The engine has the graph of this generation (after a load or a batch) */
  synced(generation: number): void;
  /** An edit was refused (a bug in the sheet's checks): logged, the sheet goes on */
  refused?(edit: BmEdit, error: BmError): void;
  /**
   * Nothing more to send: the engine has the wanted graph, less the edits it refused. Said after
   * every batch, and also when a change came to nothing to send (a value changed and changed
   * back) or every edit was refused, when no `synced` comes
   */
  settled?(): void;
  /**
   * A change has waited for the engine to take it for as long as a result of older inputs stays shown. Not said
   * of one that is put off (`hold`), whose turn comes once the one before it was seen
   */
  late?(): void;
  /** The current sheet failed to load and waits for a change or a reload. */
  loadRefused?(error: BmError): void;
  /**
   * Asked before a change's edits are sent: null sends them, a promise puts them off until it
   * resolves or something else is wanted, and then it's asked again
   */
  hold?(edits: BmEdit[], sent: BmGraph): Promise<void> | null;
  /** No engine here (`unavailable`): nothing is sent until `update` is called again */
  unavailable?(error: BmError): void;
}

export class GraphSync {
  private failedLoad: BmGraph | null = null;
  private sent: BmGraph | null = null;
  private wanted: BmGraph = { nodes: {}, wires: [] };
  private loadGraph = this.wanted;
  /**
   * The chains a probe contributed and the sheet didn't, kept until neither the wanted graph nor
   * the engine's has them: a refused drop of one is the probe's
   */
  private probeChains = new Set<string>();
  private running = false;
  /** The sheet's edits refused last time, sent again after the next batch */
  private refusedSheet = new Set<string>();
  /** A probe's refused edits, sent again once the probe changes them */
  private refusedProbe = new Set<string>();
  private disposed = false;
  private retryMs = 50;
  /** The next send is a `load` of the whole graph, not edits (another sheet shown) */
  private reloadWanted = false;
  /** The input values the engine refused when last sent (an edit setting them), by node */
  private refusedInputs = new Map<string, BmInputValue>();
  /** A `load` sent and not answered yet: the engine's graph is still the one before */
  private loadInFlight = false;
  /**
   * The engine took a load or an edit that no `synced` told of yet: another change was wanted by
   * then, or a sheet's probes come next. It's told before the sync rests, also when the change
   * wanted meanwhile leaves nothing to send
   */
  private unsaid = false;
  /** The wanted graph that the engine last got to, less the edits it refused */
  private reached: BmGraph | null = null;
  /** Ends the wait of an edit that was put off */
  private wake: (() => void) | null = null;
  /** Until `late` */
  private lateTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly client: () => Promise<BmClient>,
    private readonly listener: GraphSyncListener
  ) {}

  /** The graph the engine should have now */
  update(graph: BmGraph, loadGraph = graph): void {
    this.wanted = graph;
    this.loadGraph = loadGraph;
    for (const hash of Object.keys(graph.chains ?? {})) {
      if (loadGraph.chains?.[hash]) this.probeChains.delete(hash);
      else this.probeChains.add(hash);
    }
    for (const hash of Object.keys(loadGraph.chains ?? {})) this.probeChains.delete(hash);
    if (this.lateTimer === null) this.beLate();
    // Another graph than the one that failed, perhaps in answer to it: the next try is soon
    this.retryMs = 50;
    this.wake?.();
    void this.pump();
  }

  /**
   * Another graph altogether (another sheet shown): sent as a `load`, not as edits from
   * the graph the engine has. Edits of the old one still waiting aren't sent
   */
  reload(graph: BmGraph, loadGraph = graph): void {
    this.failedLoad = null;
    this.reloadWanted = true;
    this.refusedSheet.clear();
    this.refusedProbe.clear();
    this.refusedInputs.clear();
    this.update(graph, loadGraph);
  }

  /** Tries again what waits since the graph ended two engines (`BmClient.graphHeld`) */
  retry(): void {
    void this.pump();
  }

  /** The graph the engine has (null before the first load) */
  get engineGraph(): BmGraph | null {
    return this.sent;
  }

  get syncing(): boolean {
    return this.running;
  }

  /**
   * Whether the engine's graph is the last one given to `reload` (or the first `update`): a load
   * of it landed, none is wanted or under way. Until then the engine's nodes are another sheet's,
   * whose ids may repeat
   */
  get current(): boolean {
    return this.sent !== null && !this.reloadWanted && !this.loadInFlight;
  }

  /** Whether the engine has what is wanted now, less the edits it refused */
  get settled(): boolean {
    return this.current && this.reached === this.wanted;
  }

  /**
   * Whether the engine refused the last edit setting this node's input, and that edit's value is
   * the one `same` names: a refusal of an earlier value says nothing of the next one
   */
  inputRefused(node: string, same: (value: BmInputValue) => boolean): boolean {
    const value = this.refusedInputs.get(node);
    return value !== undefined && same(value);
  }

  /** The probe nodes with an edit the engine refused, kept while the same edit is wanted */
  refusedProbeNodes(): Set<string> {
    const out = new Set<string>();
    for (const key of this.refusedProbe) {
      const target = editTarget(JSON.parse(key) as BmEdit);
      if ('node' in target) out.add(target.node);
    }
    return out;
  }

  /** Sends edits, and notes them when the engine took them; throws when it didn't */
  private async send(edits: BmEdit[], command: () => Promise<number>): Promise<void> {
    const graph = this.sent && applyEdits(this.sent, edits);
    this.listener.sending?.(graph);
    try {
      await command();
    } catch (error) {
      this.listener.sending?.(this.sent);
      throw error;
    }
    this.sent = graph;
    this.unsaid = true;
    if (this.reloadWanted) return;
    for (const edit of edits) {
      const input = inputOf(edit);
      if (input) this.refusedInputs.delete(input.node);
    }
  }

  /** Sends edits one by one; those refused, with the engine's words */
  private async sendEach(client: BmClient, edits: BmEdit[]) {
    const refused: { edit: BmEdit; error: BmError }[] = [];
    let again: BmEdit[] = edits;
    while (again.length) {
      const list = again;
      again = [];
      let waiting: typeof refused = [];
      for (const edit of list) {
        // Another graph to load: the rest of these edits are of the old one
        if (this.reloadWanted) break;
        try {
          await this.send([edit], () => client.edit(edit));
        } catch (error) {
          waiting.push({ edit, error: refusal(error) });
          continue;
        }
        // What was refused before this one may only have waited for it
        again.push(...waiting.map(w => w.edit));
        waiting = [];
      }
      refused.push(...waiting);
    }
    return refused;
  }

  /** Counts from now on, or no more, until `late` is said */
  private beLate(isLate = true): void {
    if (this.lateTimer !== null) clearTimeout(this.lateTimer);
    this.lateTimer = null;
    if (!isLate) return;
    this.lateTimer = setTimeout(() => {
      this.lateTimer = null;
      if (this.disposed) return;
      if (this.wake) this.beLate();
      else this.listener.late?.();
    }, OLD_RESULT_MS);
  }

  private say(generation: number): void {
    this.unsaid = false;
    this.beLate(this.reached !== this.wanted);
    this.listener.synced(generation);
  }

  /** Nothing more to send */
  private rest(generation: number): void {
    this.reached = this.wanted;
    this.beLate(false);
    if (this.unsaid) this.say(generation);
    this.listener.settled?.();
  }

  dispose(): void {
    this.disposed = true;
  }

  /** A probe's chain neither wanted nor in the engine any more is no one's */
  private forgetProbeChains(): void {
    for (const hash of this.probeChains)
      if (!this.wanted.chains?.[hash] && !this.sent?.chains?.[hash]) this.probeChains.delete(hash);
  }

  private async pump(): Promise<void> {
    if (this.running || this.disposed) return;
    this.running = true;
    let asked: BmClient | null = null;
    let target = this.wanted;
    try {
      for (;;) {
        const client = await this.client();
        asked = client;
        if (this.disposed) return;
        target = this.wanted;
        if (client.graphHeld) {
          client.resumeGraph();
          // Whole, as edits would need the graph that ends the engine first
          this.reloadWanted = true;
        }
        if (!this.sent || this.reloadWanted) {
          // Probes arrive as edits so a refused probe cannot refuse the sheet's load.
          const load = this.loadGraph;
          if (this.failedLoad === load) return;
          this.reloadWanted = false;
          let generation: number;
          this.loadInFlight = true;
          this.listener.sending?.(load);
          try {
            generation = await client.load(load);
          } catch (error) {
            this.listener.sending?.(this.sent);
            this.reloadWanted = true;
            const refused = refusal(error);
            this.failedLoad = load;
            // Another sheet to load meanwhile: that one is sent. A probe changed meanwhile waits for
            // a load that succeeds, so the refusal is said now
            if (this.loadGraph !== load) continue;
            this.listener.loadRefused?.(refused);
            return;
          } finally {
            this.loadInFlight = false;
          }
          this.failedLoad = null;
          this.sent = load;
          // The load set every input: what was refused before is the engine's no longer
          this.refusedInputs.clear();
          this.unsaid = true;
          // The probes come as edits next: the graph is synced once, after them
          if (!this.reloadWanted && this.wanted === load) {
            this.rest(generation);
            return;
          }
          continue;
        }
        // The sheet's graph of this batch: `loadGraph` can change while its edits are sent
        const sheet = this.loadGraph;
        const wanted = diffGraphs(this.sent, target);
        // A probe's refusal is kept while the same edit is wanted: its next version is sent
        const keys = new Set(wanted.map(e => JSON.stringify(e)));
        for (const key of this.refusedProbe) if (!keys.has(key)) this.refusedProbe.delete(key);
        const edits = wanted.filter(e => !this.refusedProbe.has(JSON.stringify(e)));
        if (edits.length === 0) {
          if (this.wanted === target) {
            this.rest(client.generation);
            return;
          }
          continue;
        }
        const put = this.listener.hold?.(edits, this.sent);
        if (put) {
          // What waits is for the one before it to be seen
          if (this.unsaid) this.say(client.generation);
          await Promise.race([put, new Promise<void>(resolve => (this.wake = resolve))]);
          this.wake = null;
          continue;
        }
        // One refused last time would have the whole batch refused again
        const batch = edits.filter(e => !this.refusedSheet.has(JSON.stringify(e)));
        let one = edits;
        if (batch.length > 1) {
          try {
            await this.send(batch, () => client.editAll(batch));
            one = edits.filter(e => this.refusedSheet.has(JSON.stringify(e)));
          } catch (error) {
            refusal(error);
          }
        }
        const refused = await this.sendEach(client, one);
        this.refusedSheet.clear();
        for (const { edit, error } of refused) {
          // An edit of a graph no longer shown (another sheet's, whose ids may repeat): its
          // refusal isn't the shown sheet's
          const input = inputOf(edit);
          if (input && !this.reloadWanted) this.refusedInputs.set(input.node, input.value);
          const probe = isProbeEdit(edit, sheet, this.probeChains);
          (probe ? this.refusedProbe : this.refusedSheet).add(JSON.stringify(edit));
          // Its name alone: the desktop keeps the console in a log, and an edit can hold a secret
          console.warn('BitsMixer: the engine refused an edit', Object.keys(edit)[0], error);
          this.listener.refused?.(edit, error);
        }
        this.forgetProbeChains();
        if (this.wanted === target && !this.reloadWanted) {
          this.retryMs = 50;
          this.unsaid = true;
          this.rest(client.generation);
          return;
        }
      }
    } catch (error) {
      if (error instanceof BmError && error.code === 'unavailable') {
        this.listener.unavailable?.(error);
        return;
      }
      // engine-gone in the middle of a batch: the client replays the graph it has and the edits
      // it sent at the next call, so the next pump continues from `sent`
      console.warn('BitsMixer: syncing the graph failed; trying again', error);
      if (asked?.graphHeld) {
        // The same one again only when the user asks
        if (this.wanted === target) return;
      }
      const wait = this.retryMs;
      this.retryMs = Math.min(this.retryMs * 2, 2000);
      setTimeout(() => void this.pump(), wait);
    } finally {
      this.running = false;
    }
  }
}

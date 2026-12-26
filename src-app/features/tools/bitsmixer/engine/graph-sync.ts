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
  /** The engine has the graph of this generation (after a load or a batch) */
  synced(generation: number): void;
  /**
   * The engine took a batch, but the sheet has changed since: the next batch follows at once. What
   * the engine was asked before this one can be stale, so its values' keys have to be known
   */
  passed?(): void;
  /** An edit was refused (a bug in the sheet's checks): logged, the sheet goes on */
  refused?(edit: BmEdit, error: BmError): void;
  /**
   * Nothing more to send: the engine has the wanted graph, less the edits it refused. Said after
   * every batch, and also when a change came to nothing to send (a value changed and changed
   * back) or every edit was refused, when no `synced` comes
   */
  settled?(): void;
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
  /** The sheet was loaded and its probes' edits are still to come: they say it's synced */
  private loadUnsynced = false;
  /** The input values the engine refused when last sent (an edit setting them), by node */
  private refusedInputs = new Map<string, BmInputValue>();
  /** A `load` sent and not answered yet: the engine's graph is still the one before */
  private loadInFlight = false;
  /** A batch the engine took that no `synced` told of, as another change was wanted by then */
  private unsaid = false;
  /** How often the engine took a value for an input node, and the graphs and definitions it took */
  private readonly valuesTaken = new Map<string, number>();
  private graphsTaken = 0;
  /** The edits sent and not answered yet: the engine has the values before them, or theirs */
  private sending: readonly BmEdit[] = [];
  /** Ends the wait of an edit that was put off */
  private wake: (() => void) | null = null;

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
    this.loadUnsynced = false;
    this.refusedSheet.clear();
    this.refusedProbe.clear();
    this.refusedInputs.clear();
    this.update(graph, loadGraph);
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

  /**
   * Whether the engine refused the last edit setting this node's input, and that edit's value is
   * the one `same` names: a refusal of an earlier value says nothing of the next one
   */
  inputRefused(node: string, same: (value: BmInputValue) => boolean): boolean {
    const value = this.refusedInputs.get(node);
    return value !== undefined && same(value);
  }

  /**
   * Names the value the engine has for an input node: the same name, the same value. Null while an
   * edit that sets it is on its way, as the engine may have either value then
   */
  inputTaken(node: string): string | null {
    if (this.loadInFlight) return null;
    for (const edit of this.sending)
      if ('setChain' in edit || inputOf(edit)?.node === node) return null;
    return `${this.graphsTaken}:${this.valuesTaken.get(node) ?? 0}`;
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

  /** Notes the edits the engine took */
  private took(edits: BmEdit[]): void {
    if (this.sent) this.sent = applyEdits(this.sent, edits);
    for (const edit of edits) {
      if ('setChain' in edit) this.graphsTaken++;
      const input = inputOf(edit);
      if (input) this.valuesTaken.set(input.node, (this.valuesTaken.get(input.node) ?? 0) + 1);
    }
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
        this.sending = [edit];
        try {
          await client.edit(edit);
          this.took([edit]);
        } catch (error) {
          waiting.push({ edit, error: refusal(error) });
          continue;
        } finally {
          this.sending = [];
        }
        // What was refused before this one may only have waited for it
        again.push(...waiting.map(w => w.edit));
        waiting = [];
      }
      refused.push(...waiting);
    }
    return refused;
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
    try {
      for (;;) {
        const client = await this.client();
        if (this.disposed) return;
        const target = this.wanted;
        if (!this.sent || this.reloadWanted) {
          // Probes arrive as edits so a refused probe cannot refuse the sheet's load.
          const load = this.loadGraph;
          if (this.failedLoad === load) return;
          this.reloadWanted = false;
          let generation: number;
          this.loadInFlight = true;
          try {
            generation = await client.load(load);
          } catch (error) {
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
          this.graphsTaken++;
          // The load set every input: what was refused before is the engine's no longer
          this.refusedInputs.clear();
          // The probes come as edits next: the graph is synced once, after them
          if (!this.reloadWanted && this.loadGraph === load) {
            if (this.wanted === load) {
              this.listener.synced(generation);
              this.listener.settled?.();
              return;
            }
            this.loadUnsynced = true;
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
            if (this.loadUnsynced || this.unsaid) {
              this.loadUnsynced = false;
              this.unsaid = false;
              this.listener.synced(client.generation);
            }
            this.listener.settled?.();
            return;
          }
          continue;
        }
        const put = this.listener.hold?.(edits, this.sent);
        if (put) {
          // What waits is for the one before it to be seen
          if (this.unsaid) {
            this.unsaid = false;
            this.listener.synced(client.generation);
          }
          await Promise.race([put, new Promise<void>(resolve => (this.wake = resolve))]);
          this.wake = null;
          continue;
        }
        // One refused last time would have the whole batch refused again
        const batch = edits.filter(e => !this.refusedSheet.has(JSON.stringify(e)));
        let one = edits;
        if (batch.length > 1) {
          this.sending = batch;
          try {
            await client.editAll(batch);
            this.took(batch);
            one = edits.filter(e => this.refusedSheet.has(JSON.stringify(e)));
          } catch (error) {
            refusal(error);
          } finally {
            this.sending = [];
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
          console.warn('BitsMixer: the engine refused an edit', edit, error);
          this.listener.refused?.(edit, error);
        }
        this.forgetProbeChains();
        this.unsaid = !this.reloadWanted;
        if (this.wanted === target && !this.reloadWanted) {
          this.retryMs = 50;
          this.loadUnsynced = false;
          this.unsaid = false;
          this.listener.synced(client.generation);
          this.listener.settled?.();
          return;
        }
        if (!this.reloadWanted) this.listener.passed?.();
      }
    } catch (error) {
      if (error instanceof BmError && error.code === 'unavailable') {
        this.listener.unavailable?.(error);
        return;
      }
      // engine-gone in the middle of a batch: the client replays the graph it has and the edits
      // it sent at the next call, so the next pump continues from `sent`
      console.warn('BitsMixer: syncing the graph failed; trying again', error);
      const wait = this.retryMs;
      this.retryMs = Math.min(this.retryMs * 2, 2000);
      setTimeout(() => void this.pump(), wait);
    } finally {
      this.running = false;
    }
  }
}

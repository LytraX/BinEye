/**
 * The page's side of the web engine while engines stop at any point and in every way: the client, its transport
 * and the graph's sync are the page's own, over a model of the worker. What is asked is asked again as a strip
 * does, and by hand as a copy does. However the engines end, each request is answered once and only once, every
 * node that doesn't end an engine shows what the last graph gives, also beside some that do, the page says that
 * the engine stops exactly while one of those is asked for and names it, a document's file holds the last save
 * that was answered or a later one, and the engines started for a change of the sheet are counted, however late
 * a strip asks again.
 *
 * At every moment, by the model's own time: no strip has a result of older inputs for longer than a strip keeps
 * one, a node that works quickly has its result soon beside any that work for long, and what an edit changed or
 * *Try again* is for is asked of an engine soon.
 *
 * More of it: STOPS_MODEL_SEQUENCES, from STOPS_MODEL_FIRST.
 */
import { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmGraph, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { BM_WORKER_PROTOCOL, checkToWorker, type Json } from '@shared/tools/bitsmixer/web/protocol';
import { WorkerTransport } from '@shared/tools/bitsmixer/web/transport';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { OLD_RESULT_MS, OldResults, STALE_MS } from '@/bitsmixer/stores/old-results';
import { applyEdits } from './graph-glue';
import { GraphSync } from './graph-sync';

const SEQUENCES = Number(process.env.STOPS_MODEL_SEQUENCES ?? 300);
const FIRST = Number(process.env.STOPS_MODEL_FIRST ?? 1);

/** A value that ends the engine that works on it, always; one that ends it as the graph comes */
const DEADLY = 'deadly';
const DEADLY_GRAPH = 'deadly graph';
/** One that is worked on for a while before it ends the engine */
const DEADLY_LATE = `${DEADLY} late`;
const DEADLY_LATE_MS = 2000;
/** A value that takes long */
const SLOW = 'slow';
/** A value that a trap ends the engine at, and that is harmless elsewhere */
const BAD = 'bad';
/** A node made of another one: its value as it is, a digest of it, or a trap's */
const FROM = 'from ';
const DIGEST = 'digest ';
const TRAP = 'trap ';
const MADE = [FROM, DIGEST, TRAP] as const;
/** What a file holds when an engine ended within its first save: no document yet */
const PART = 'a part';

/** How long a strip has the result of older inputs, once the sheet's are others */
const OLD_MS = STALE_MS + 1200;
/** What works quickly has its result by then, and what is to be tried again is, but for what asks late */
const SOON_MS = 6000;

/** The desktop's engine has as many requests at once: the others wait, and a cancel doesn't find them */
const SLOTS = 16;
/** All that is asked for has its result by then, also what works for long, one after another */
const ENOUGH_MS = 1_000_000;

/** `fatal`: the worker's own word; `silent`: the browser ended it and tells the page nothing */
const WAYS = ['fatal', 'error', 'unreadable', 'silent'] as const;

/** Web Locks of the origin: the worker's folder is locked for as long as it lives */
class ModelLocks {
  private readonly held = new Map<string, (() => void)[]>();
  hold(name: string): void {
    this.held.set(name, []);
  }
  free(name: string): void {
    const waiting = this.held.get(name) ?? [];
    this.held.delete(name);
    for (const grant of waiting) setTimeout(grant, 5);
  }
  request(name: string, grant: () => unknown): Promise<unknown> {
    return new Promise(resolve => {
      const go = () => resolve(grant());
      const waiting = this.held.get(name);
      if (waiting) waiting.push(go);
      else setTimeout(go, 1);
    });
  }
}

/** What outlasts an engine, and what the test decides of the engines */
class World {
  readonly locks = new ModelLocks();
  readonly disk = new Map<string, string>();
  readonly engines: ModelWorker[] = [];
  /** No engine ends but by what it is asked for */
  isCalm = false;
  ended = 0;
  /** The request ids any engine was sent */
  readonly asked = new Set<number>();
  readonly wrong: string[] = [];
  /** How many more engines end by chance, and how likely each step ends one */
  chance = 0;
  odds = 0;
  /** The longest a value takes, in ms */
  work = 3;
  /** The engine works on several values at once, as the desktop's does */
  isParallel = false;
  /** How likely the first cancel of a request is lost */
  losses = 0;
  /** Each strip asks again after a change, as the page's do, not only one whose value is another */
  asksAll = false;
  /** How long a slow value takes, in ms */
  slow = 1500;
  /** How much later than at once a strip asks again after a stop, at most, in ms: a hidden tab's does */
  lateness = 0;
  /** When an engine was last asked for each node */
  readonly triedAt = new Map<string, number>();
  constructor(readonly rng: Rng) {}

  unlucky(): boolean {
    if (!this.chance || this.rng.next() >= this.odds) return false;
    this.chance--;
    return true;
  }
}

interface Ticket {
  node: string;
  priority: number;
  /** Its work, in ms */
  left: number;
}

class ModelWorker {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  over = false;
  /** The page knows that it's over */
  private isLeft = false;
  byChance = false;
  private readonly lock: string;
  private readonly files = new Set<string>();
  private readonly docs = new Map<string, string>();
  private readonly tickets = new Map<number, Ticket>();
  /** The requests whose first cancel was lost */
  private readonly lost = new Set<number>();
  private graph: BmGraph | null = null;
  private generation = 0;
  private last = 0;
  private told = 0;
  private ready = false;
  private working = false;

  constructor(private readonly world: World) {
    this.lock = `folder-${world.engines.push(this)}`;
  }

  postMessage(m: Json): void {
    const bad = checkToWorker(m);
    if (bad) this.world.wrong.push(`a message that is refused: ${bad}`);
    this.last = Math.max(this.last, performance.now() + this.world.rng.int(3));
    setTimeout(() => !this.over && this.take(m), this.last - performance.now());
  }

  terminate(): void {
    this.isLeft = true;
    if (this.over) return;
    this.over = true;
    this.world.locks.free(this.lock);
  }

  private unlucky(): boolean {
    this.byChance ||= this.world.unlucky();
    return this.byChance;
  }

  /** The engine ends by itself */
  end(): void {
    if (this.over) return;
    this.world.ended++;
    const way = this.world.rng.pick(WAYS);
    if (way === 'fatal') this.send({ t: 'fatal', reason: 'crash', message: 'RangeError' });
    this.over = true;
    this.world.locks.free(this.lock);
    const event = { message: 'end', preventDefault: () => undefined } as ErrorEvent;
    if (way === 'error') this.tell(() => this.onerror?.(event));
    if (way === 'unreadable') this.tell(() => this.onmessageerror?.());
  }

  /** Each event is a task of its own, after the one before it */
  private tell(event: () => void): void {
    this.told = Math.max(this.told, performance.now()) + 1;
    setTimeout(event, this.told - performance.now());
  }

  private send(m: Json, bytes?: ArrayBuffer): void {
    const data = bytes ? { ...m, bytes } : m;
    const event = { data } as MessageEvent;
    this.tell(() => this.onmessage?.(event));
  }

  private reply(m: Json, reply: Json, bytes?: ArrayBuffer): void {
    this.send({ t: 'reply', id: m.id, reply }, bytes);
  }

  private take(m: Json): void {
    if (this.unlucky()) return this.end();
    if (m.t !== 'hello' && !this.ready) this.world.wrong.push(`${String(m.t)} before the hello`);
    switch (m.t) {
      case 'hello':
        if (this.unlucky()) {
          this.reply(m, { ok: false, error: { code: 'failed', message: 'no memory' } });
          return;
        }
        this.ready = true;
        this.world.locks.hold(this.lock);
        this.reply(m, { ok: true, protocol: BM_WORKER_PROTOCOL, folder: this.lock });
        return;
      case 'file':
        this.files.add(String(m.file));
        this.reply(m, { ok: true, size: 4 });
        return;
      case 'command': {
        const cmd = m.cmd as Json;
        this.command(m, cmd);
        return;
      }
      case 'request':
        if (this.world.asked.has(m.id as number)) this.world.wrong.push('a request sent twice');
        this.world.asked.add(m.id as number);
        if (!this.graph) this.world.wrong.push('a request without a graph');
        this.world.triedAt.set(String(m.node), performance.now());
        this.tickets.set(m.id as number, {
          node: String(m.node),
          priority: Number(m.priority ?? 1),
          left: this.world.rng.int(this.world.work + 1) + this.lasts(String(m.node)),
        });
        this.slice();
        return;
      case 'cancel': {
        const rid = m.rid as number;
        // The desktop's can come before the engine has its request, and is lost
        const { isParallel, rng, losses } = this.world;
        const isEarly = !this.lost.has(rid) && rng.next() < losses;
        const isLost = isParallel && (isEarly || !this.underWay.some(([id]) => id === rid));
        if (isLost) this.lost.add(rid);
        const found = !isLost && this.tickets.delete(rid);
        if (found)
          this.reply({ id: m.rid }, { ok: true, outcome: 'cancelled', state: 'cancelled' });
        this.reply(m, { ok: true, found });
        return;
      }
    }
  }

  private command(m: Json, cmd: Json): void {
    const { doc, file } = cmd as Record<string, string>;
    switch (cmd.cmd) {
      case 'docCreate':
      case 'docOpen':
        if (!this.files.has(file)) this.world.wrong.push(`${file} isn't the engine's`);
        if (this.docs.has(doc)) this.world.wrong.push(`${doc} is opened twice`);
        if (cmd.cmd === 'docCreate') {
          if (this.isSaved(file)) this.world.wrong.push('a save that was written is emptied');
          this.world.disk.set(file, '');
        } else if (!this.isSaved(file)) {
          const error = { code: 'document', reason: 'notContainer', message: 'too short' };
          this.reply(m, { ok: false, error });
          return;
        }
        this.docs.set(doc, file);
        break;
      case 'docSave': {
        const into = String(this.docs.get(doc));
        if (!this.docs.has(doc)) this.world.wrong.push('a save into a document that is not open');
        if (this.unlucky()) {
          this.world.disk.set(into, this.world.disk.get(into) || PART);
          return this.end();
        }
        this.world.disk.set(into, String(cmd.manifest));
        // Saved, and gone before it could say so
        if (this.unlucky()) return this.end();
        break;
      }
      case 'load':
      case 'edit': {
        const edits = (cmd.edits ?? [cmd.edit]) as Parameters<typeof applyEdits>[1];
        const graph = cmd.graph as BmGraph;
        if (cmd.cmd === 'edit' && !this.graph) this.world.wrong.push('an edit without a graph');
        this.graph = cmd.cmd === 'load' ? graph : applyEdits(this.graph ?? { nodes: {} }, edits);
        if (JSON.stringify(this.graph).includes(DEADLY_GRAPH)) return this.end();
        this.reply(m, { ok: true, generation: ++this.generation });
        return;
      }
    }
    this.reply(m, { ok: true, nodes: {}, generation: this.generation });
  }

  private isSaved(file: string): boolean {
    return !['', PART].includes(this.world.disk.get(file) ?? '');
  }

  private lasts(node: string): number {
    const value = this.graph && valueOf(this.graph, node);
    if (value?.startsWith(DEADLY_LATE)) return DEADLY_LATE_MS;
    return value?.startsWith(SLOW) ? this.world.slow : 0;
  }

  /** It has it to work on, or ended at it and the page doesn't know yet */
  has(node: string): boolean {
    return !this.isLeft && [...this.tickets.values()].some(ticket => ticket.node === node);
  }

  /** What it works on now: the first `SLOTS`, or the first of the highest priority */
  private get underWay(): [number, Ticket][] {
    const all = [...this.tickets];
    if (this.world.isParallel) return all.sort(([a], [b]) => a - b).slice(0, SLOTS);
    return all.sort(([, a], [, b]) => b.priority - a.priority).slice(0, 1);
  }

  private slice(): void {
    if (this.working) return;
    this.working = true;
    const least = Math.min(...this.underWay.map(([, { left }]) => left));
    const slice = Math.max(least > 100 ? 25 : 1, Math.floor(this.world.work / 1000));
    setTimeout(() => {
      this.working = false;
      if (this.over || !this.tickets.size) return;
      if (this.unlucky()) return this.end();
      for (const [id, ticket] of this.underWay) {
        if ((ticket.left -= slice) >= 0) {
          // Those of the same priority take turns
          this.tickets.delete(id);
          this.tickets.set(id, ticket);
          continue;
        }
        const value = this.graph && valueOf(this.graph, ticket.node);
        if (value?.startsWith(DEADLY)) return this.end();
        this.tickets.delete(id);
        if (value === null) {
          const error = { key: 'engine.errors.graphUnknownNode', values: {}, node: ticket.node };
          this.reply({ id }, { ok: true, outcome: 'error', state: 'error', error });
          continue;
        }
        const bytes = new TextEncoder().encode(value);
        const size = bytes.length;
        this.reply({ id }, { ok: true, outcome: 'value', state: 'done', size }, bytes.buffer);
      }
      this.slice();
    }, slice);
  }
}

/** What a node gives, or null for one that isn't there or has nothing to be made of */
const valueOf = (graph: BmGraph, node: string): string | null => {
  const n = graph.nodes[node];
  if (n?.type === 'input') return 'text' in n.value ? n.value.text : null;
  const wire = graph.wires?.find(w => w.to === `${node}.in`);
  const given = wire ? valueOf(graph, wire.from.split('.')[0]) : null;
  if (given === null || n?.type !== 'op' || n.op === FROM) return given;
  if (n.op === TRAP && given.startsWith(BAD)) return `${DEADLY} ${given}`;
  // What comes before it ends the engine, or takes long
  return given.startsWith(DEADLY) || given.startsWith(SLOW) ? given : n.op + given;
};
const madeOf = (value: string): { op: string; from: string } | null => {
  const op = MADE.find(o => value.startsWith(o));
  return op ? { op, from: value.slice(op.length) } : null;
};
const graphOf = (values: Record<string, string>): BmGraph => {
  const graph: BmGraph = { nodes: {}, wires: [] };
  for (const [id, value] of Object.entries(values)) {
    const made = madeOf(value);
    if (!made) {
      graph.nodes[id] = { type: 'input', value: { text: value } };
      continue;
    }
    graph.nodes[id] = { type: 'op', op: made.op };
    if (made.from in values) graph.wires?.push({ from: `${made.from}.out`, to: `${id}.in` });
  }
  return graph;
};

/** The page: the client over its transport, the graph's sync, and a strip for each node */
class Page {
  readonly transport: WorkerTransport;
  readonly client: BmClient;
  readonly sync: GraphSync;
  readonly shown = new Map<string, string>();
  private readonly old = new OldResults(STALE_MS, ids => this.drop(ids));
  private readonly copies = new Set<{ id: string; value: string; request: BmRequest }>();
  failing = false;
  /** The nodes that the page names */
  named: readonly string[] = [];
  values: Record<string, string>;
  /** Copies by hand without an end */
  copying = 0;
  /** Engines that the client knows to have ended */
  gone = 0;
  readonly cancelled = new Set<string>();
  settledTwice = 0;
  private readonly strips = new Map<string, { request: BmRequest; value: string | null }>();
  /** What each node's strip was last answered for */
  private readonly answered = new Map<string, string | null>();

  constructor(
    private readonly world: World,
    values: Record<string, string>
  ) {
    this.values = values;
    const createWorker = () => {
      const worker: unknown = new ModelWorker(world);
      return worker as Worker;
    };
    this.transport = new WorkerTransport({
      createWorker,
      glue: 'https://example.test/bm-engine.mjs',
      wasm: new ArrayBuffer(64),
    });
    this.client = new BmClient(this.transport, { waitsAfterStops: true });
    this.client.on(e => {
      if (e.type === 'engine-gone') this.gone++;
      if (e.type !== 'failing') return;
      this.failing = e.failing;
      this.named = e.nodes;
    });
    this.sync = new GraphSync(() => Promise.resolve(this.client), {
      synced: () => this.refresh(),
      late: () => {
        const graph = graphOf(this.values);
        const old = [...this.shown].filter(([id, text]) => text !== valueOf(graph, id));
        const since = performance.now() - OLD_RESULT_MS;
        for (const [id] of old) this.old.note(id, true, since);
        this.isLate ||= old.length > 0;
      },
      settled: () => {
        if (this.isLate) this.refresh();
        const graph = this.sync.engineGraph;
        if (graph) this.client.checkpoint(graph, new Set());
      },
    });
    this.sync.update(graphOf(values));
  }

  set(values: Record<string, string>): void {
    this.values = values;
    this.sync.update(graphOf(values));
  }

  private valueOf(id: string): string | null {
    const graph = this.sync.engineGraph;
    return graph && valueOf(graph, id);
  }

  private drop(ids: readonly string[]): void {
    for (const id of ids) {
      this.shown.delete(id);
      this.answered.delete(id);
    }
  }

  /** As the engine's store does */
  private age(id: string): void {
    this.old.note(id, this.shown.has(id) && this.shown.get(id) !== this.valueOf(id));
  }

  /** Results went before the engine had the change */
  private isLate = false;

  refresh(): void {
    this.isLate = false;
    for (const id of NODES) this.age(id);
    // A copy of a value that is another one now is given up
    for (const copy of [...this.copies])
      if (this.valueOf(copy.id) !== copy.value) copy.request.cancel();
    for (const [id, strip] of this.strips)
      if (!this.sync.engineGraph?.nodes[id]) strip.request.cancel();
    for (const id of Object.keys(this.sync.engineGraph?.nodes ?? {})) {
      const value = this.valueOf(id);
      const last = this.strips.get(id)?.value ?? this.answered.get(id);
      if (last !== value || this.world.asksAll) this.ask(id);
    }
  }

  private ask(id: string): void {
    if (this.cancelled.has(id) || !this.sync.engineGraph?.nodes[id]) return;
    this.strips.get(id)?.request.cancel();
    const value = this.valueOf(id);
    const request = this.client.request(id, undefined, 0, 64, {
      priority: 3,
      value: String(value),
    });
    this.strips.set(id, { request, value });
    let settled = 0;
    const settle = () => {
      if (++settled > 1) this.settledTwice++;
      return this.strips.get(id)?.request === request && this.strips.delete(id);
    };
    request.result.then(
      w => {
        if (!settle()) return;
        this.answered.set(id, value);
        this.shown.set(id, new TextDecoder().decode(w.bytes));
        this.age(id);
      },
      (error: unknown) => {
        if (!settle()) return;
        if (error instanceof BmError && error.code === 'engine-gone') {
          const again = () => !this.strips.has(id) && this.ask(id);
          setTimeout(again, 100 + this.world.rng.int(this.world.lateness + 1));
          return;
        }
        this.shown.delete(id);
        this.age(id);
        if (error instanceof BmError && error.code === 'cancelled') this.answered.delete(id);
        else this.answered.set(id, value);
      }
    );
  }

  /** By hand, as a copy: it's given up when its engine ends */
  copy(id: string): void {
    const value = this.valueOf(id);
    if (value === null) return;
    const { gone } = this;
    this.copying++;
    let settled = 0;
    const settle = () => {
      this.copying--;
      if (++settled > 1) this.settledTwice++;
    };
    const request = this.client.request(id, undefined, 0, 64, { now: true, value });
    const copy = { id, value, request };
    this.copies.add(copy);
    request.result
      .finally(() => this.copies.delete(copy))
      .then(settle, (error: unknown) => {
        settle();
        // Without a graph there is nothing to copy from
        const { takesGraph } = asked(this);
        const refused = error instanceof BmError && error.code === 'engine-gone' && takesGraph;
        if (refused && this.world.isCalm && this.gone === gone && !isDeadly(value))
          this.world.wrong.push('a copy of a node that ends no engine is refused');
      });
  }

  cancel(id: string): void {
    this.cancelled.add(id);
    this.answered.delete(id);
    this.shown.delete(id);
    this.strips.get(id)?.request.cancel();
    this.client.resume();
  }

  tryAgain(): void {
    this.client.tryAgain();
    this.sync.retry();
    this.refresh();
  }

  run(): void {
    const again = [...this.cancelled];
    this.cancelled.clear();
    this.tryAgain();
    for (const id of again) this.ask(id);
  }

  get waiting(): string[] {
    return [...this.strips.keys()];
  }

  /** The last save that was answered */
  heard: string | null = null;

  /** As a document's delayed write: made again when its engine stopped */
  async save(doc: string, text: string): Promise<void> {
    for (let n = 0; ; n++) {
      try {
        await this.client.docSave(doc, { manifest: text });
        this.heard = text;
        return;
      } catch (error) {
        if (n === 2 || !(error instanceof BmError) || error.code !== 'engine-gone') throw error;
      }
    }
  }
}

/** The clock goes from one timer to the next, and all that one leads to is done before the next */
async function wait(
  ms: number,
  until: () => boolean = () => false,
  watch: () => void = () => undefined
): Promise<void> {
  let over = false;
  setTimeout(() => (over = true), ms);
  for (;;) {
    for (let turn = 0; turn < 40; turn++) await Promise.resolve();
    watch();
    if (over || until()) return;
    jest.advanceTimersToNextTimer();
  }
}

const NODES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const isDeadly = (value: string | null) => value?.startsWith(DEADLY) === true;

const complaints: string[] = [];
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation((...said) => complaints.push(said.join(' ')));
});
afterEach(() => {
  expect(complaints.splice(0)).toEqual([]);
  jest.useRealTimers();
  Reflect.deleteProperty(navigator, 'locks');
});

function worldOf(seed: number): World {
  const world = new World(new Rng(seed));
  Object.defineProperty(navigator, 'locks', { configurable: true, value: world.locks });
  return world;
}

/** What the page's nodes ask for, and what ends an engine of it: itself, not what comes before it */
function asked(page: Page) {
  const graph = graphOf(page.values);
  const nodes = Object.keys(graph.nodes).filter(id => !page.cancelled.has(id));
  const isCause = (id: string) => isDeadly(valueOf(graph, id));
  const isBehind = (id: string): boolean => {
    const from = madeOf(page.values[id] ?? '')?.from;
    if (from === undefined) return false;
    return (nodes.includes(from) && isCause(from)) || isBehind(from);
  };
  const causes = nodes.filter(id => isCause(id) && !isBehind(id));
  const first = (id: string): string => {
    const from = madeOf(page.values[id] ?? '')?.from;
    return from !== undefined && isCause(from) ? first(from) : id;
  };
  /** The first in line, though its own strip is cancelled: a copy of it may have shown it */
  const firsts = [...new Set(causes.map(first))];
  const takesGraph = !Object.values(page.values).some(v => v.startsWith(DEADLY_GRAPH));
  return { graph, nodes, isCause, causes, firsts, takesGraph };
}

/** Once nothing more happens: what a user sees of the sheet */
function look(page: Page, world: World, when: string): void {
  const { graph, nodes, isCause, causes, firsts, takesGraph } = asked(page);
  const say = (what: string) => world.wrong.push(`${what}, ${when}`);
  if (page.failing !== (causes.length > 0 || !takesGraph))
    say(page.failing ? 'says that the engine stops, and none does' : 'says nothing of the stops');
  if (page.failing !== page.client.failing) say('the last word is not the client’s');
  if (page.copying) say('a copy without an end');
  if (!takesGraph) return;
  const named = [...page.named].sort().join();
  if (named !== causes.sort().join() && named !== firsts.sort().join())
    say(`names ${page.named.join(' ') || 'none'}, not ${causes.join(' ') || 'none'}`);
  for (const id of nodes.filter(n => !isCause(n))) {
    const value = valueOf(graph, id) ?? undefined;
    if (page.shown.get(id) !== value) say(`${id} ends no engine and has no result`);
    if (page.waiting.includes(id)) say(`${id} ends no engine and waits`);
  }
}

/** What holds at every moment, of a page whose engines end only by what they are asked for */
class Watch {
  /** Since when each node is without its result, or has one of older inputs */
  private readonly without = new Map<string, number>();
  private readonly older = new Map<string, number>();
  /** What an engine is to be asked for since the last change */
  private wanted: string[] = [];
  private changedAt = 0;
  /** The sheet as it was last looked at */
  private sheet: ReturnType<Watch['read']> | null = null;
  /** By then, but for what a strip asks late */
  private readonly soon: number;

  constructor(
    private readonly page: Page,
    private readonly world: World
  ) {
    // Two of the nodes end an engine each, after one that both were asked of, and each time strips are late
    this.soon = SOON_MS + 4 * world.lateness;
  }

  /** The user did something: the nodes that an engine is to be asked for then */
  changed(wanted: readonly string[]): void {
    this.changedAt = performance.now();
    this.without.clear();
    this.wanted = [...wanted];
  }

  private read() {
    const { values, cancelled } = this.page;
    const { graph, nodes, isCause, causes, takesGraph } = asked(this.page);
    const known = nodes.map(id => {
      const value = valueOf(graph, id);
      const isQuick = value !== null && !isCause(id) && !value.startsWith(SLOW);
      return { id, value, isQuick };
    });
    return { values, cancelled: cancelled.size, known, causes, takesGraph };
  }

  look(): void {
    const { page, world } = this;
    if (this.sheet?.values !== page.values || this.sheet.cancelled !== page.cancelled.size)
      this.sheet = this.read();
    const { known, causes, takesGraph } = this.sheet;
    const now = performance.now();
    if (!takesGraph) {
      this.older.clear();
      this.without.clear();
      this.changedAt = now;
      return;
    }
    const since = (all: Map<string, number>, id: string, holds: boolean) => {
      if (!holds) all.delete(id);
      else if (!all.has(id)) all.set(id, now);
      return now - (all.get(id) ?? now);
    };
    for (const { id, value, isQuick } of known) {
      const isOld = page.shown.has(id) && page.shown.get(id) !== value;
      if (since(this.older, id, isOld) > OLD_MS) world.wrong.push(`${id} shows an old result`);
      if (since(this.without, id, isQuick && page.shown.get(id) !== value) > this.soon)
        world.wrong.push(`${id} works quickly and waits for long`);
    }
    this.wanted = this.wanted.filter(
      id => causes.includes(id) && (world.triedAt.get(id) ?? -1) < this.changedAt
    );
    if (this.wanted.length && now - this.changedAt > this.soon)
      world.wrong.push(`${this.wanted.join(' ')} is not tried again`);
  }
}

async function sequence(seed: number): Promise<string[]> {
  const rng = new Rng(seed * 7919);
  const world = worldOf(seed);
  world.chance = rng.pick([0, 0, 0, 1, 2, 5, 12]);
  world.isCalm = world.chance === 0;
  world.odds = rng.pick([0.02, 0.1, 0.4]);
  world.work = rng.pick([0, 3, 40]);
  world.isParallel = rng.int(2) === 0;
  world.losses = rng.pick([0, 0.2, 1]);
  world.asksAll = rng.int(2) === 0;
  world.slow = rng.pick([1500, 30_000]);
  world.lateness = rng.pick([0, 0, 900, 2000]);
  const given = world.chance;
  const plain = Object.fromEntries(NODES.map((id, k) => [id, String(k)]));
  const sheet = { ...plain, d: `${SLOW} 1`, e: `${DIGEST}a`, f: `${TRAP}a`, g: `${DIGEST}b` };
  const page = new Page(world, rng.int(2) ? sheet : plain);
  // An engine that ends as it opens the file: it's opened again, as a user would
  let file = '';
  for (let n = 0; n < 50 && !file; n++) {
    let tried = false;
    void page.client
      .openFile(new Blob(['work']))
      .then(
        f => (file = f.file),
        (error: BmError) => {
          if (error.code === 'refused') world.wrong.push('a file refused by an engine that ended');
        }
      )
      .finally(() => (tried = true));
    await wait(200_000, () => tried);
  }
  let open = false;
  for (let n = 0; n < 50 && !open; n++) {
    let tried = false;
    void page.client
      .docCreate('work', file)
      .then(
        () => (open = true),
        () => undefined
      )
      .finally(() => (tried = true));
    await wait(200_000, () => tried);
  }
  if (!open) world.wrong.push('a document that never opens');
  const saves: Promise<void>[] = [];
  let made = 0;
  const save = () => {
    const text = `save ${++made}`;
    saves.push(page.save('work', text).catch(() => undefined));
  };
  const change = (id: string, value: string | null) => {
    const { [id]: _before, ...rest } = page.values;
    page.set(value === null ? rest : { ...rest, [id]: value });
  };
  // The engines that a change may start: the one it needs, one more as what is asked together ends it, and one
  // for each node that ends it alone
  let allowed = world.engines.length + world.chance + 1;
  const allow = () => {
    const { nodes, isCause, causes } = asked(page);
    // After one that ended by chance, what is made of a cause can be tried before its strip asks, if that's late
    const isLate = world.lateness > 0 && !world.isCalm;
    allowed += 2 + (isLate ? nodes.filter(isCause) : causes).length;
  };
  const watch = new Watch(page, world);
  const watched = (ms: number) =>
    wait(ms, undefined, world.isCalm ? () => watch.look() : undefined);
  for (let k = 0; k < 12; k++) {
    const id = rng.pick(NODES);
    const deadly = asked(page).causes;
    const culprit = deadly.length ? rng.pick(deadly) : id;
    const before = page.values;
    let isTry = false;
    rng.weighted([
      [() => change(id, String(rng.int(1e6))), 6],
      [() => change(id, `${SLOW} ${rng.int(1e6)}`), 5],
      [() => change(deadly.length < 2 ? id : culprit, `${DEADLY} ${rng.int(1e6)}`), 4],
      [() => change(deadly.length < 2 ? id : culprit, `${DEADLY_LATE} ${rng.int(1e6)}`), 2],
      [() => change(culprit, `${rng.int(1e6)} again`), 3],
      [() => change(rng.pick(NODES.slice(0, 3)), `${BAD} ${rng.int(1e6)}`), 5],
      // Of one before it, so that there is no loop
      [() => change('h', rng.pick(MADE) + rng.pick(NODES.slice(0, 7))), 2],
      [() => change('g', rng.pick(MADE) + rng.pick(NODES.slice(0, 6))), 2],
      [() => change(id, DEADLY_GRAPH), 1],
      [() => change(id, null), 2],
      [() => page.cancel(id), 2],
      [() => (page.run(), (isTry = true)), 2],
      [() => (page.tryAgain(), (isTry = true)), 3],
      [() => (page.copy(culprit), (allowed += 2)), 3],
      [() => page.copy(id), 3],
      [save, 4],
      [() => (save(), page.copy(culprit), (allowed += 2)), 2],
    ])();
    allow();
    const isTried = (n: string) => world.engines.some(engine => engine.has(n));
    watch.changed(NODES.filter(n => (isTry ? !isTried(n) : page.values[n] !== before[n])));
    const ms = rng.pick([0, 1, 5, 30, 130, 400, 3000, 20_000]);
    await watched(ms);
    const { causes, takesGraph } = asked(page);
    if (world.isCalm && ms >= 1000 && page.failing && !causes.length && takesGraph)
      world.wrong.push('says that the engine stops while it works');
    if (world.engines.length > allowed) {
      world.wrong.push(`${world.engines.length} engines, not ${allowed}`);
      break;
    }
  }
  // No engine ends by chance any more; one that ended as it started is given up after 30 s
  world.chance = 0;
  await watched(ENOUGH_MS);
  if (world.isCalm) look(page, world, 'after the changes');
  const engines = world.engines.length;
  await wait(60_000);
  if (world.engines.length > engines) world.wrong.push('engines start without an end');
  if (world.engines.length > allowed)
    world.wrong.push(`${world.engines.length} engines, not ${allowed} (${given} by chance)`);
  // One that ended by chance as nothing else was asked of it is told from one that always does
  page.tryAgain();
  await wait(ENOUGH_MS);
  look(page, world, 'tried again');
  const live = world.engines.filter(e => !e.over);
  if (live.length > 1) world.wrong.push(`${live.length} engines at once`);
  const kept = world.disk.get(file) ?? '';
  if (page.heard && Number(kept.split(' ')[1]) < Number(page.heard.split(' ')[1]))
    world.wrong.push(`the file has ${kept}, and ${page.heard} was answered`);
  if (page.heard && !kept) world.wrong.push('the file is empty after a save that was answered');
  // Whatever stopped the engines goes, and the results come back by themselves
  const good = Object.fromEntries(NODES.map((id, k) => [id, `${seed}.${k}`]));
  page.set(good);
  await wait(5000);
  if (!page.cancelled.size) look(page, world, 'repaired');
  page.run();
  await wait(5000);
  look(page, world, 'repaired and run');
  if (page.waiting.length) world.wrong.push(`no answer for ${page.waiting.join(' ')}`);
  if (page.client.pendingCount) world.wrong.push('requests without an end');
  if (page.settledTwice) world.wrong.push('a request answered twice');
  saves.push(page.save('work', 'the last').catch(() => undefined));
  await wait(2000);
  if (world.disk.get(file) !== 'the last') world.wrong.push('the last save is not in the file');
  page.client.dispose();
  await wait(3000);
  await Promise.all(saves);
  return [...new Set(world.wrong)];
}

it('answers what is asked, names what ends the engines, and starts few', async () => {
  const failed: string[] = [];
  const rules = new Map<string, number[]>();
  for (let seed = FIRST; seed < FIRST + SEQUENCES; seed++) {
    const wrong = await sequence(seed);
    if (!wrong.length) continue;
    if (failed.length < 5) failed.push(`seed ${seed}:\n  ${wrong.join('\n  ')}`);
    for (const what of new Set(wrong.map(w => w.replace(/\b(\d+|[a-h]( [a-h])*)\b/g, '#'))))
      rules.set(what, [...(rules.get(what) ?? []), seed]);
  }
  const counted = [...rules].map(
    ([what, seeds]) => `${seeds.length} × ${what} (seeds ${seeds.slice(0, 5).join(' ')})`
  );
  expect([...failed, ...counted].join('\n')).toBe('');
}, 600_000);

it('says that the engine stops though another node is answered each time, and stops trying', async () => {
  const world = worldOf(1);
  world.work = 0;
  const page = new Page(world, { a: 'an answer', b: DEADLY });
  await wait(10_000);
  expect(page.shown.get('a')).toBe('an answer');
  expect(page.failing).toBe(true);
  expect(world.engines).toHaveLength(2);
  // A change elsewhere is tried once, and what it changed is there
  page.set({ a: 'another', b: DEADLY });
  await wait(10_000);
  expect(world.engines).toHaveLength(3);
  expect(page.failing).toBe(true);
  page.set({ a: 'another' });
  await wait(1000);
  expect(page.shown.get('a')).toBe('another');
  expect(page.failing).toBe(false);
});

it('never takes a long work for an engine that stopped', async () => {
  const world = worldOf(2);
  world.work = 0;
  const page = new Page(world, { a: '1' });
  await wait(100);
  world.work = 3_600_000;
  page.set({ a: '1', b: '2' });
  await wait(4 * 3_600_000);
  expect(world.engines).toHaveLength(1);
  expect(page.shown.get('b')).toBe('2');
  expect(page.failing).toBe(false);
}, 300_000);

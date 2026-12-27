/**
 * The page's side of the web engine while engines stop at any point and in every way: the client, its transport
 * and the graph's sync are the page's own, over a model of the worker. What is asked is asked again as a strip
 * does. However the engines end, each request is answered once and only once, a node shows what the last graph
 * gives, a document's file holds the last save that was answered, and a sheet that stops every engine doesn't
 * start one after another.
 *
 * More of it: STOPS_MODEL_SEQUENCES, from STOPS_MODEL_FIRST.
 */
import { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmGraph, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { BM_WORKER_PROTOCOL, checkToWorker, type Json } from '@shared/tools/bitsmixer/web/protocol';
import { WorkerTransport } from '@shared/tools/bitsmixer/web/transport';
import { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { applyEdits } from './graph-glue';
import { GraphSync } from './graph-sync';

const SEQUENCES = Number(process.env.STOPS_MODEL_SEQUENCES ?? 300);
const FIRST = Number(process.env.STOPS_MODEL_FIRST ?? 1);

/** A value that ends the engine that works on it, always; one that ends it as the graph comes */
const DEADLY = 'deadly';
const DEADLY_GRAPH = 'deadly graph';
/** What a file holds when an engine ended within its first save: no document yet */
const PART = 'a part';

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
  /** The page has heard that its document is saved */
  saved = false;
  readonly engines: ModelWorker[] = [];
  /** The request ids any engine was sent */
  readonly asked = new Set<number>();
  readonly wrong: string[] = [];
  /** How many more engines end by chance, and how likely each step ends one */
  chance = 0;
  odds = 0;
  /** The longest a value takes, in ms */
  work = 3;
  constructor(readonly rng: Rng) {}

  unlucky(): boolean {
    if (!this.chance || this.rng.next() >= this.odds) return false;
    this.chance--;
    return true;
  }
}

class ModelWorker {
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  over = false;
  byChance = false;
  private readonly lock: string;
  private readonly files = new Set<string>();
  private readonly docs = new Map<string, string>();
  private readonly tickets = new Map<number, { node: string; left: number }>();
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
    this.tell(() => this.onmessage?.({ data } as MessageEvent));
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
      case 'command':
        this.command(m, m.cmd as Json);
        return;
      case 'request':
        if (this.world.asked.has(m.id as number)) this.world.wrong.push('a request sent twice');
        this.world.asked.add(m.id as number);
        this.tickets.set(m.id as number, {
          node: String(m.node),
          left: this.world.rng.int(this.world.work + 1),
        });
        this.slice();
        return;
      case 'cancel': {
        const found = this.tickets.delete(m.rid as number);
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
          if (this.world.saved) this.world.wrong.push('a saved document is emptied');
          this.world.disk.set(file, '');
        } else if (['', PART].includes(this.world.disk.get(file) ?? '')) {
          const error = { code: 'document', reason: 'notZip', message: 'too short' };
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
        if (cmd.cmd === 'edit' && !this.graph) this.world.wrong.push('an edit without a graph');
        this.graph =
          cmd.cmd === 'load'
            ? (cmd.graph as BmGraph)
            : applyEdits(this.graph ?? { nodes: {} }, edits);
        if (JSON.stringify(this.graph).includes(DEADLY_GRAPH)) return this.end();
        this.reply(m, { ok: true, generation: ++this.generation });
        return;
      }
    }
    this.reply(m, { ok: true, nodes: {}, generation: this.generation });
  }

  private slice(): void {
    if (this.working) return;
    this.working = true;
    const slice = Math.max(1, Math.floor(this.world.work / 1000));
    setTimeout(() => {
      this.working = false;
      if (this.over || !this.tickets.size) return;
      if (this.unlucky()) return this.end();
      for (const [id, ticket] of [...this.tickets]) {
        if ((ticket.left -= slice) >= 0) continue;
        const value = this.graph && valueOf(this.graph, ticket.node);
        if (value === DEADLY) return this.end();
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

const valueOf = (graph: BmGraph, node: string): string | null => {
  const n = graph.nodes[node];
  return n?.type === 'input' && 'text' in n.value ? n.value.text : null;
};
const graphOf = (values: Record<string, string>): BmGraph => ({
  nodes: Object.fromEntries(
    Object.entries(values).map(([id, text]) => [id, { type: 'input', value: { text } }])
  ),
  wires: [],
});

/** The page: the client over its transport, the graph's sync, and a strip for each node */
class Page {
  readonly transport: WorkerTransport;
  readonly client: BmClient;
  readonly sync: GraphSync;
  readonly shown = new Map<string, string>();
  failing = false;
  values: Record<string, string>;
  private readonly strips = new Map<string, BmRequest>();
  private readonly cancelled = new Set<string>();
  settledTwice = 0;

  constructor(
    private readonly world: World,
    values: Record<string, string>
  ) {
    this.values = values;
    this.transport = new WorkerTransport({
      createWorker: () => new ModelWorker(world) as unknown as Worker,
      glue: 'https://example.test/bm-engine.mjs',
      wasm: new ArrayBuffer(64),
    });
    this.client = new BmClient(this.transport, { waitsAfterStops: true });
    this.client.on(e => {
      if (e.type === 'failing') this.failing = e.failing;
    });
    this.sync = new GraphSync(() => Promise.resolve(this.client), {
      synced: () => this.refresh(),
    });
    this.sync.update(graphOf(values));
  }

  set(values: Record<string, string>): void {
    this.values = values;
    this.sync.update(graphOf(values));
  }

  refresh(): void {
    for (const id of Object.keys(this.sync.engineGraph?.nodes ?? {})) this.ask(id);
  }

  private ask(id: string): void {
    if (this.cancelled.has(id) || !this.sync.engineGraph?.nodes[id]) return;
    this.strips.get(id)?.cancel();
    const asked = this.client.request(id, undefined, 0, 64);
    this.strips.set(id, asked);
    let settled = 0;
    const settle = () => {
      if (++settled > 1) this.settledTwice++;
      return this.strips.get(id) === asked && this.strips.delete(id);
    };
    asked.result.then(
      w => settle() && this.shown.set(id, new TextDecoder().decode(w.bytes)),
      (error: unknown) => {
        if (!settle()) return;
        if (error instanceof BmError && error.code === 'engine-gone')
          setTimeout(() => !this.strips.has(id) && this.ask(id), 100);
      }
    );
  }

  cancel(id: string): void {
    this.cancelled.add(id);
    this.strips.get(id)?.cancel();
    this.client.resume();
  }

  run(): void {
    this.cancelled.clear();
    this.client.resume();
    this.sync.retry();
    this.refresh();
  }

  get waiting(): string[] {
    return [...this.strips.keys()];
  }

  /** As a document's delayed write: made again when its engine stopped */
  async save(doc: string, text: string): Promise<void> {
    for (let n = 0; ; n++) {
      try {
        await this.client.docSave(doc, { manifest: text });
        this.world.saved = true;
        return;
      } catch (error) {
        if (n === 2 || !(error instanceof BmError) || error.code !== 'engine-gone') throw error;
      }
    }
  }
}

/** The clock goes from one timer to the next, and all that one leads to is done before the next */
async function wait(ms: number, until: () => boolean = () => false): Promise<void> {
  let over = false;
  setTimeout(() => (over = true), ms);
  for (;;) {
    for (let turn = 0; turn < 40; turn++) await Promise.resolve();
    if (over || until()) return;
    jest.advanceTimersToNextTimer();
  }
}

const NODES = ['a', 'b', 'c', 'd'];

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  Reflect.deleteProperty(navigator, 'locks');
});

function worldOf(seed: number): World {
  const world = new World(new Rng(seed));
  Object.defineProperty(navigator, 'locks', { configurable: true, value: world.locks });
  return world;
}

async function sequence(seed: number): Promise<string[]> {
  const rng = new Rng(seed * 7919);
  const world = worldOf(seed);
  world.chance = rng.pick([0, 1, 2, 5, 12]);
  world.odds = rng.pick([0.02, 0.1, 0.4]);
  world.work = rng.pick([0, 3, 40]);
  const page = new Page(world, { a: '1', b: '2', c: '3' });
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
  for (let k = 0; k < 10; k++) {
    const id = rng.pick(NODES);
    rng.weighted([
      [() => page.set({ ...page.values, [id]: String(rng.int(1e6)) }), 8],
      [() => page.set({ ...page.values, [id]: DEADLY }), 3],
      [() => page.set({ ...page.values, [id]: DEADLY_GRAPH }), 1],
      [() => page.cancel(id), 2],
      [() => page.run(), 2],
      [
        () => {
          const rest = { ...page.values };
          delete rest[id];
          page.set(rest);
        },
        2,
      ],
      [() => saves.push(page.save('work', `save ${k}`).catch(() => undefined)), 4],
    ])();
    const before = world.engines.length + world.chance;
    await wait(rng.pick([0, 1, 5, 30, 200, 3000]));
    // One change of the user's: the engines that end by chance, two that it ends itself, and the next
    const started = world.engines.length + world.chance - before;
    if (started > 6) world.wrong.push(`${started} engines after one change`);
  }
  // No engine ends by chance any more; one that ended as it started is given up after 30 s
  world.chance = 0;
  await wait(100_000);
  const deadly = Object.values(page.values).filter(v => v.startsWith(DEADLY));
  const engines = world.engines.length;
  await wait(60_000);
  if (world.engines.length > engines) world.wrong.push('engines start without an end');
  const byChance = world.engines.slice(-2).some(e => e.byChance);
  if (!deadly.length && !byChance && page.failing)
    world.wrong.push('says that the engine stops, and it runs');
  if (page.failing !== page.client.failing) world.wrong.push('the last word is not the client’s');
  const live = world.engines.filter(e => !e.over);
  if (live.length > 1) world.wrong.push(`${live.length} engines at once`);
  // Whatever stopped the engines goes, and the results come back by themselves
  const good = Object.fromEntries(NODES.map((id, k) => [id, `${seed}.${k}`]));
  page.set(good);
  await wait(5000);
  page.run();
  await wait(5000);
  for (const id of NODES)
    if (page.shown.get(id) !== good[id])
      world.wrong.push(`${id} shows ${page.shown.get(id)}, not ${good[id]}`);
  if (page.waiting.length) world.wrong.push(`no answer for ${page.waiting.join(' ')}`);
  if (page.failing) world.wrong.push('says that the engine stops, and all is there');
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

it('answers what is asked once, and starts no engine after another', async () => {
  const failed: string[] = [];
  for (let seed = FIRST; seed < FIRST + SEQUENCES && failed.length < 5; seed++) {
    const wrong = await sequence(seed);
    if (wrong.length) failed.push(`seed ${seed}:\n  ${wrong.join('\n  ')}`);
  }
  expect(failed.join('\n')).toBe('');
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

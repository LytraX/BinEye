import { BmClient } from './client';
import { BmError, errorOfReply } from './errors';
import type {
  BmClientEvent,
  BmEngineEvent,
  BmGraph,
  BmPieceReply,
  BmPieceRequest,
  BmTransport,
  BmWritePiece,
} from './types';

type Json = Record<string, unknown>;

/** A transport over a fake engine: values are node -> bytes; it records what it was sent */
class FakeTransport implements BmTransport {
  readonly kind = 'fake';
  readonly maxPiece: number;
  commands: Json[] = [];
  pieces: BmPieceRequest[] = [];
  writes: BmWritePiece[] = [];
  /** The engine's answer to a write */
  answer: (req: BmWritePiece) => Promise<BmPieceReply> = req => {
    const size = this.values[req.node].byteLength;
    const written = Math.max(0, Math.min(req.length, size - req.offset));
    return Promise.resolve({ ok: true, outcome: 'value', state: 'done', written, size });
  };
  cancels: number[] = [];
  values: Record<string, Uint8Array> = {};
  generation = 0;
  /** A piece that waits until the test lets it go */
  hold: ((req: BmPieceRequest) => Promise<BmPieceReply | null>) | null = null;
  refuse: ((cmd: Json) => BmPieceReply | null) | null = null;
  private listeners = new Set<(e: BmEngineEvent) => void>();

  constructor(maxPiece = 4) {
    this.maxPiece = maxPiece;
  }

  command(cmd: Json): Promise<Json> {
    this.commands.push(cmd);
    const refused = this.refuse?.(cmd);
    if (refused) return Promise.resolve(refused as unknown as Json);
    if (cmd.cmd === 'load' || cmd.cmd === 'edit')
      return Promise.resolve({ ok: true, generation: ++this.generation });
    if (cmd.cmd === 'status')
      return Promise.resolve({ ok: true, generation: this.generation, nodes: {} });
    return Promise.resolve({ ok: true });
  }

  async piece(req: BmPieceRequest): Promise<{ reply: BmPieceReply; bytes: Uint8Array }> {
    this.pieces.push(req);
    if (this.hold) {
      const r = await this.hold(req);
      if (r) return { reply: r, bytes: new Uint8Array(0) };
    }
    const v = this.values[req.node];
    if (!v) {
      return {
        reply: {
          ok: true,
          outcome: 'error',
          state: 'error',
          error: {
            key: 'engine.errors.graphUnknownNode',
            values: { node: req.node },
            node: req.node,
          },
        },
        bytes: new Uint8Array(0),
      };
    }
    const bytes = v.slice(req.offset, req.offset + req.length);
    return {
      reply: {
        ok: true,
        outcome: 'value',
        length: bytes.byteLength,
        size: v.byteLength,
        state: 'done',
      },
      bytes,
    };
  }

  write(req: BmWritePiece): Promise<BmPieceReply> {
    this.writes.push(req);
    return this.answer(req);
  }

  cancel(rid: number): void {
    this.cancels.push(rid);
  }

  onEvent(listener: (e: BmEngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(e: BmEngineEvent): void {
    for (const l of this.listeners) l(e);
  }

  dispose(): void {
    this.listeners.clear();
  }
}

const GRAPH: BmGraph = {
  nodes: {
    in: { type: 'input', value: { text: 'aGVsbG8=' } },
    b64: { type: 'op', op: 'encode.base64.decode' },
  },
  wires: [{ from: 'in.out', to: 'b64.in' }],
};

function bytesOf(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

describe('BmClient: a stretch the engine writes', () => {
  const into = { file: 'f1', at: 2, last: false };
  function fake() {
    const t = new FakeTransport();
    t.values.b64 = bytesOf('hello');
    return { t, c: new BmClient(t) };
  }

  it('is one call however long, and says how much there was', async () => {
    const { t, c } = fake();
    expect(
      await c.writeValue('b64', 'out', 2, 100, into, { priority: 3, item: 2, pass: 4 })
    ).toEqual({
      written: 3,
      size: 5,
    });
    expect(t.writes).toEqual([
      {
        rid: expect.any(Number),
        node: 'b64',
        port: 'out',
        offset: 2,
        length: 100,
        priority: 3,
        item: 2,
        pass: 4,
        ...into,
      },
    ]);
    expect(t.pieces).toEqual([]);
  });

  it('is cancelled by its signal, and settles only with the engine’s answer', async () => {
    const { t, c } = fake();
    let answer: (r: BmPieceReply) => void = () => undefined;
    t.answer = () => new Promise(resolve => (answer = resolve));
    const stop = new AbortController();
    let settled = false;
    const writing = c.writeValue('b64', 'out', 0, 5, into, { signal: stop.signal });
    void writing.catch(() => undefined).finally(() => (settled = true));
    await new Promise(resolve => setTimeout(resolve, 0));
    stop.abort();
    expect(t.cancels).toEqual([t.writes[0].rid]);
    await new Promise(resolve => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    answer({ ok: true, outcome: 'cancelled', state: 'cancelled' });
    await expect(writing).rejects.toMatchObject({ code: 'cancelled' });
  });

  it('gives a stale end, a refused file and an engine that stopped as their errors', async () => {
    const { t, c } = fake();
    t.answer = () => Promise.resolve({ ok: true, outcome: 'stale', state: 'idle' });
    await expect(c.writeValue('b64', 'out', 0, 5, into)).rejects.toMatchObject({ code: 'stale' });
    t.answer = () =>
      Promise.resolve({ ok: false, error: { code: 'writeGap' } } as unknown as BmPieceReply);
    await expect(c.writeValue('b64', 'out', 0, 5, into)).rejects.toBeInstanceOf(BmError);
    t.answer = () => new Promise(() => undefined);
    const writing = c.writeValue('b64', 'out', 0, 5, into);
    await new Promise(resolve => setTimeout(resolve, 0));
    t.emit({ state: 'gone', reason: 'crash', exitCode: 1, pid: 1 } as BmEngineEvent);
    await expect(writing).rejects.toMatchObject({ code: 'engine-gone' });
  });
});

describe('BmClient', () => {
  it('loads, edits and tracks the generation', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    expect(await c.load(GRAPH)).toBe(1);
    expect(await c.edit({ setBypass: { node: 'b64', bypass: true } })).toBe(2);
    expect(c.generation).toBe(2);
    expect(t.commands.map(x => x.cmd)).toEqual(['load', 'edit']);
  });

  it('gives a window, cut into the transport pieces and put together', async () => {
    const t = new FakeTransport(4);
    t.values.b64 = bytesOf('hello world');
    const c = new BmClient(t);
    await c.load(GRAPH);
    const w = await c.request('b64', undefined, 1, 9, { priority: 5, pin: true }).result;
    expect(new TextDecoder().decode(w.bytes)).toBe('ello worl');
    expect(w.offset).toBe(1);
    expect(w.size).toBe(11);
    expect(t.pieces.map(p => [p.offset, p.length])).toEqual([
      [1, 4],
      [5, 4],
      [9, 1],
    ]);
    expect(t.pieces.every(p => p.priority === 5 && p.pin === true)).toBe(true);
  });

  it('stops asking where the value ends', async () => {
    const t = new FakeTransport(4);
    t.values.b64 = bytesOf('hello');
    const c = new BmClient(t);
    await c.load(GRAPH);
    const w = await c.request('b64', undefined, 0, 100).result;
    expect(new TextDecoder().decode(w.bytes)).toBe('hello');
    expect(t.pieces.length).toBe(2);
  });

  it("turns a node's error into a BmError with its key and node", async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    await c.load(GRAPH);
    const e = (await c.request('nope', undefined, 0, 4).result.catch(x => x)) as BmError;
    expect(e).toBeInstanceOf(BmError);
    expect(e.code).toBe('op-error');
    expect(e.key).toBe('engine.errors.graphUnknownNode');
    expect(e.node).toBe('nope');
  });

  it('keeps the graph when the engine refuses a load', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    await c.load(GRAPH);
    t.refuse = cmd =>
      cmd.cmd === 'load'
        ? { ok: false, error: { code: 'refused', key: 'engine.errors.graphCycle', values: {} } }
        : null;
    const e = (await c.load({ nodes: {} }).catch(x => x)) as BmError;
    expect(e.code).toBe('refused');
    expect(e.key).toBe('engine.errors.graphCycle');
    expect(c.generation).toBe(1);
    // The graph sent again after a restart is the one that loaded
    t.refuse = null;
    t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 10 });
    await c.status();
    expect(t.commands.filter(x => x.cmd === 'load').pop()?.graph).toEqual(GRAPH);
  });

  it('cancels the piece in flight, and the request ends as cancelled', async () => {
    const t = new FakeTransport();
    t.values.b64 = bytesOf('hello world');
    let letGo: (r: BmPieceReply) => void = () => undefined;
    t.hold = () => new Promise(resolve => (letGo = resolve));
    const c = new BmClient(t);
    await c.load(GRAPH);
    const r = c.request('b64', undefined, 0, 4);
    await new Promise(resolve => setTimeout(resolve, 0));
    r.cancel();
    expect(t.cancels).toEqual([t.pieces[0].rid]);
    letGo({ ok: true, outcome: 'cancelled', state: 'cancelled' });
    const e = (await r.result.catch(x => x)) as BmError;
    expect(e.code).toBe('cancelled');
    expect(c.pendingCount).toBe(0);
  });

  it('cancels through an AbortSignal', async () => {
    const t = new FakeTransport();
    let letGo: (r: BmPieceReply) => void = () => undefined;
    t.hold = () => new Promise(resolve => (letGo = resolve));
    const c = new BmClient(t);
    await c.load(GRAPH);
    const ac = new AbortController();
    const r = c.request('b64', undefined, 0, 4, { signal: ac.signal });
    await new Promise(resolve => setTimeout(resolve, 0));
    ac.abort();
    expect(t.cancels.length).toBe(1);
    letGo({ ok: true, outcome: 'cancelled' });
    expect(((await r.result.catch(x => x)) as BmError).code).toBe('cancelled');
  });

  it('ends pending requests when the engine goes, then sends the graph again first', async () => {
    const t = new FakeTransport();
    t.values.b64 = bytesOf('hello world');
    const c = new BmClient(t);
    const events: BmClientEvent[] = [];
    c.on(e => events.push(e));
    await c.load(GRAPH);
    await c.edit({ setBypass: { node: 'b64', bypass: true } });
    const both = [
      { setBypass: { node: 'b64', bypass: false } },
      { setLimits: { node: 'b64', limits: { maxInput: 9 } } },
    ];
    expect(await c.editAll(both)).toBe(3);
    t.hold = () => new Promise(() => undefined); // never answers: the engine died with it
    const r = c.request('b64', undefined, 0, 4);
    await new Promise(resolve => setTimeout(resolve, 0));
    t.emit({ event: 'engine', state: 'gone', reason: 'limit', exitCode: 3, pid: 10 });
    const e = (await r.result.catch(x => x)) as BmError;
    expect(e.code).toBe('engine-gone');
    expect(e.reason).toBe('limit');
    expect(events.some(x => x.type === 'engine-gone')).toBe(true);

    // The next request: the load, the edit and the edits sent as one go first, as they were
    t.hold = null;
    t.commands = [];
    const w = await c.request('b64', undefined, 6, 5).result;
    expect(new TextDecoder().decode(w.bytes)).toBe('world');
    expect(t.commands.map(x => x.cmd)).toEqual(['load', 'edit', 'edit']);
    expect((t.commands[1].edit as Json).setBypass).toEqual({ node: 'b64', bypass: true });
    expect(t.commands[2]).toEqual({ cmd: 'edit', edits: both });
    expect(events.find(x => x.type === 'restart')).toEqual({
      type: 'restart',
      restarts: 1,
      replayed: 3,
      before: 3,
      generation: c.generation,
    });
    expect(c.restarts).toBe(1);
  });

  it('keeps no input value past a checkpoint: a new engine gets the checkpoint graph alone', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    await c.load(GRAPH);
    // An Input typed into: each value is an edit, and each would stay for a replay
    const value = (n: number) => ({ hex: '78'.repeat(n) });
    for (let n = 1; n <= 5; n++) await c.edit({ setInput: { node: 'in', value: value(n) } });
    const settled: BmGraph = {
      ...GRAPH,
      nodes: { ...GRAPH.nodes, in: { type: 'input', value: value(5) } },
    };
    c.checkpoint(settled, new Set());
    await c.edit({ setBypass: { node: 'b64', bypass: true } });
    t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 3, pid: 10 });
    t.commands = [];
    await c.status();
    expect(t.commands.map(x => x.cmd)).toEqual(['load', 'edit', 'status']);
    expect((t.commands[0].graph as BmGraph).nodes.in).toEqual({ type: 'input', value: value(5) });
    expect((t.commands[1].edit as Json).setBypass).toEqual({ node: 'b64', bypass: true });
  });

  it('sends the graph again to an engine it has not seen', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    t.emit({ event: 'engine', state: 'started', pid: 1, startMs: 20, starts: 1 });
    await c.load(GRAPH);
    t.emit({ event: 'engine', state: 'started', pid: 2, startMs: 20, starts: 2 });
    t.commands = [];
    await c.status();
    expect(t.commands.map(x => x.cmd)).toEqual(['load', 'status']);
  });

  it('takes an engine already running as its own after a reload, replaying for another', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    const events: BmClientEvent[] = [];
    c.on(e => events.push(e));
    // A page reloaded: the host kept its engine, and says only that it runs
    c.noteRunning({ pid: 7, startMs: 30, starts: 1 });
    expect(events).toEqual([{ type: 'engine-started', pid: 7, startMs: 30, starts: 1 }]);
    await c.load(GRAPH);
    // The same engine says it started: nothing to send again
    t.emit({ event: 'engine', state: 'started', pid: 7, startMs: 30, starts: 1 });
    t.commands = [];
    await c.status();
    expect(t.commands.map(x => x.cmd)).toEqual(['status']);
    // Another engine: this page's graph again
    t.emit({ event: 'engine', state: 'started', pid: 8, startMs: 30, starts: 2 });
    t.commands = [];
    await c.status();
    expect(t.commands.map(x => x.cmd)).toEqual(['load', 'status']);
    // An engine already heard of isn't taken again
    c.noteRunning({ pid: 9, startMs: 30, starts: 3 });
    expect(events.filter(e => e.type === 'engine-started')).toHaveLength(3);
  });

  it('marks a replay to do when a reply says the engine is gone', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    await c.load(GRAPH);
    t.hold = () =>
      Promise.resolve<BmPieceReply>({
        ok: false,
        error: { code: 'engine-gone', reason: 'crash', message: 'gone' },
      });
    const e = (await c.request('b64', undefined, 0, 1).result.catch(x => x)) as BmError;
    expect(e.code).toBe('engine-gone');
    t.hold = null;
    t.commands = [];
    await c.status();
    expect(t.commands.map(x => x.cmd)).toEqual(['load', 'status']);
  });

  it('opens the documents again for a write, without the graph', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    await c.load(GRAPH);
    await c.docOpen('d', 'f1', true);
    t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 });
    t.commands = [];
    await c.docSave('d', { manifest: '{}' });
    expect(t.commands.map(x => x.cmd)).toEqual(['docOpen', 'docSave']);
    t.commands = [];
    await c.status();
    expect(t.commands.map(x => x.cmd)).toEqual(['load', 'status']);
  });

  it('makes a document again that no save has answered for, and opens it after one', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    const gone = () =>
      t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 });
    await c.docCreate('d', 'f1');
    gone();
    t.commands = [];
    await c.docSave('d', { manifest: '{}' });
    expect(t.commands.map(x => x.cmd)).toEqual(['docCreate', 'docSave']);
    gone();
    t.commands = [];
    await c.docSave('d', { manifest: '{}' });
    expect(t.commands.map(x => x.cmd)).toEqual(['docOpen', 'docSave']);
  });

  it('forwards status events', () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    const events: BmClientEvent[] = [];
    c.on(e => events.push(e));
    t.emit({
      event: 'status',
      generation: 3,
      nodes: { b64: { state: 'running', done: 5, total: 10 } },
    });
    expect(events).toEqual([
      { type: 'status', generation: 3, nodes: { b64: { state: 'running', done: 5, total: 10 } } },
    ]);
  });
});

describe('BmClient: engines that end at the same work', () => {
  const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
  /** `in` has its value each time; `b64` ends the engine */
  async function deadly(waitsAfterStops = true) {
    const t = new FakeTransport();
    t.values.in = bytesOf('in');
    t.values.b64 = bytesOf('b64');
    t.hold = ({ node }) => (node === 'b64' ? new Promise(() => undefined) : Promise.resolve(null));
    const c = new BmClient(t, { waitsAfterStops });
    const said: boolean[] = [];
    c.on(e => e.type === 'failing' && said.push(e.failing));
    await c.load(GRAPH);
    const ask = (node: string, o = {}) => {
      const r = c.request(node, undefined, 0, 4, o);
      const got = { says: '' };
      r.result.then(
        w => (got.says = new TextDecoder().decode(w.bytes)),
        (e: BmError) => (got.says = e.code)
      );
      return { got, cancel: () => r.cancel() };
    };
    const stop = async (reason: 'crash' | 'killed' = 'crash') => {
      const lost = ask('b64');
      await tick();
      t.emit({ event: 'engine', state: 'gone', reason, exitCode: 1, pid: 1 });
      await tick();
      expect(lost.got.says).toBe('engine-gone');
    };
    return { t, c, said, ask, stop };
  }

  it('asks no third one, though another request is answered in between, until the graph changes', async () => {
    const { t, c, said, ask, stop } = await deadly();
    await stop();
    const other = ask('in');
    await tick();
    expect([other.got.says, c.failing]).toEqual(['in', false]);
    await stop();
    expect([c.failing, said]).toEqual([true, [true]]);
    t.commands = [];
    const waiting = [ask('b64'), ask('in')];
    await tick();
    expect([t.commands, waiting.map(w => w.got.says)]).toEqual([[], ['', '']]);
    t.hold = null;
    await c.edit({ setBypass: { node: 'b64', bypass: true } });
    // What ended the engines comes last
    await tick();
    expect(waiting.map(w => w.got.says)).toEqual(['', 'in']);
    await tick(100);
    expect(waiting.map(w => w.got.says)).toEqual(['b64', 'in']);
    expect([c.failing, said]).toEqual([false, [true, false]]);
  });

  it('goes on when the user asks for it, and a request that waits can be cancelled', async () => {
    const { t, c, ask, stop } = await deadly();
    await stop();
    await stop();
    const [left, waiting] = [ask('in'), ask('b64')];
    left.cancel();
    await tick();
    expect([left.got.says, waiting.got.says]).toEqual(['cancelled', '']);
    t.hold = null;
    c.resume();
    await tick(100);
    expect([waiting.got.says, c.failing]).toEqual(['b64', false]);
  });

  it('reads what the user asks for meanwhile, but not what ended the engines', async () => {
    const { t, c, ask, stop } = await deadly();
    await stop();
    await stop();
    const pieces = t.pieces.length;
    const [other, same] = [ask('in', { now: true }), ask('b64', { now: true })];
    await tick();
    expect([other.got.says, same.got.says]).toEqual(['in', 'engine-gone']);
    expect(t.pieces.length - pieces).toBe(1);
    expect(c.failing).toBe(true);
  });

  it('counts no engine that a Cancel ended, and another value of the node is another work', async () => {
    const { c, ask, stop, t } = await deadly();
    await stop('killed');
    await stop('killed');
    await stop();
    expect(c.failing).toBe(false);
    ask('b64', { value: 'another' });
    await tick();
    t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 });
    expect(c.failing).toBe(false);
  });

  it('waits for nothing in a client that wasn’t made to', async () => {
    const { t, c, said, ask, stop } = await deadly(false);
    await stop();
    await stop();
    await stop();
    t.hold = null;
    const next = ask('b64');
    await tick();
    expect([next.got.says, c.failing, said]).toEqual(['b64', false, []]);
  });
});

describe('errorOfReply', () => {
  it('maps the host codes and the outcomes', () => {
    expect(errorOfReply({ ok: true, outcome: 'value' })).toBeNull();
    expect(errorOfReply({ ok: true, generation: 1 })).toBeNull();
    expect(errorOfReply({ ok: true, outcome: 'stale' })?.code).toBe('stale');
    expect(errorOfReply({ ok: false, error: { code: 'bad-json' } })?.code).toBe('bad-command');
    expect(errorOfReply({ ok: false, error: { code: 'not-approved' } })?.code).toBe('refused');
    expect(errorOfReply({ ok: false, error: { code: 'something-new' } })?.code).toBe('transport');
    const gone = errorOfReply({ ok: false, error: { code: 'engine-gone', reason: 'killed' } });
    expect(gone?.code).toBe('engine-gone');
    expect(gone?.reason).toBe('killed');
  });
});
describe('a compaction that is followed', () => {
  /** An engine that answers with `steps`, then with the end */
  function engine(steps: number) {
    const t = new FakeTransport();
    let left = steps;
    t.refuse = ({ cmd }) => {
      if (cmd !== 'docCompact' && cmd !== 'docCompactMore') return null;
      const done = steps - left + 1;
      const reply = left-- > 0 ? { more: true, done, total: steps + 1 } : { fileSize: 9 };
      return { ok: true, ...reply } as unknown as BmPieceReply;
    };
    return { t, c: new BmClient(t) };
  }

  it('goes in steps, and says each', async () => {
    const { t, c } = engine(2);
    const said: number[][] = [];
    const progress = (...at: [number, number]) => said.push(at);
    const saved = await c.docCompact('a', 'b', 'f', { manifest: '{}' }, { progress });
    expect(saved.fileSize).toBe(9);
    expect(said).toEqual([
      [1, 3],
      [2, 3],
    ]);
    const step = expect.any(Number) as number;
    expect(t.commands.slice(1)).toEqual([
      { cmd: 'docCompactMore', into: 'b', step },
      { cmd: 'docCompactMore', into: 'b', step },
    ]);
  });

  it('stopped, lets go of its file and gives the reason', async () => {
    const { t, c } = engine(5);
    const stop = new AbortController();
    const progress = () => stop.abort(new Error('enough'));
    const watch = { signal: stop.signal, progress };
    await expect(c.docCompact('a', 'b', 'f', { manifest: '{}' }, watch)).rejects.toThrow('enough');
    expect(t.commands.map(({ cmd }) => cmd)).toEqual(['docCompact', 'docClose']);
  });

  it('without a watch is one command', async () => {
    const { t, c } = engine(0);
    await c.docCompact('a', 'b', 'f', { manifest: '{}' });
    expect(t.commands).toEqual([
      { cmd: 'docCompact', doc: 'a', into: 'b', file: 'f', manifest: '{}' },
    ]);
  });
});

import { BmClient } from './client';
import { BmError, errorOfReply } from './errors';
import type {
  BmClientEvent,
  BmEngineEvent,
  BmGoneReason,
  BmGraph,
  BmPieceReply,
  BmPieceRequest,
  BmRequestOptions,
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

  secrets(rid: number, cmd: Json): Promise<Json> {
    return this.command({ ...cmd, rid });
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

describe('BmClient: the secrets a document keeps', () => {
  const block = { version: 1 };
  const values = [{ name: 'KEY', value: 'k' }];
  function fake(reply: Json) {
    const t = new FakeTransport();
    const sent: Json[] = [];
    t.secrets = (rid, cmd) => {
      sent.push({ rid, ...cmd });
      return Promise.resolve(reply);
    };
    return { t, c: new BmClient(t), sent };
  }

  it('gives the block and the values, and asks no more than it was given', async () => {
    const sealing = fake({ ok: true, block });
    expect(await sealing.c.secretsSeal({ values, password: 'p' })).toEqual({ block });
    expect(await sealing.c.secretsSeal({ values, old: block })).toEqual({ block });
    const rid = expect.any(Number);
    expect(sealing.sent).toEqual([
      { rid, cmd: 'secretsSeal', values, password: 'p' },
      { rid, cmd: 'secretsSeal', values, old: block },
    ]);
    const opening = fake({ ok: true, values: { KEY: 'k' } });
    expect(await opening.c.secretsOpen({ block, password: 'p' })).toEqual({ values: { KEY: 'k' } });
  });

  it('answers with what was refused, and rejects when the engine stops', async () => {
    const { t, c } = fake({ ok: true, refused: 'wrongPassword' });
    expect(await c.secretsOpen({ block, password: 'p' })).toEqual({ error: 'wrongPassword' });
    const gone = { ok: false, error: { code: 'engine-gone', reason: 'crash', message: 'gone' } };
    t.secrets = () => Promise.resolve(gone);
    await expect(c.secretsOpen({ block, password: 'p' })).rejects.toMatchObject({
      code: 'engine-gone',
    });
  });

  it('is given up by its signal, and settles with the engine’s answer', async () => {
    const { t, c } = fake({});
    let rid = -1;
    let answer: (reply: Json) => void = () => undefined;
    t.secrets = id => {
      rid = id;
      return new Promise(resolve => (answer = resolve));
    };
    const stop = new AbortController();
    const opening = c.secretsOpen({ block, password: 'p' }, { signal: stop.signal });
    await new Promise(resolve => setTimeout(resolve, 0));
    stop.abort();
    expect(t.cancels).toEqual([rid]);
    answer({ ok: true, outcome: 'cancelled' });
    expect(await opening).toEqual({ error: 'cancelled' });
    const late = c.secretsOpen({ block, password: 'p' }, { signal: stop.signal });
    expect(await late).toEqual({ error: 'cancelled' });
  });
});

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

  it.each([true, false])(
    'sends nothing of a request that the engine ended before (waitsAfterStops: %s)',
    async waitsAfterStops => {
      const t = new FakeTransport();
      t.values.in = bytesOf('in');
      const c = new BmClient(t, { waitsAfterStops });
      await c.load(GRAPH);
      const asked = c.request('in', undefined, 0, 2).result;
      t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 });
      await expect(asked).rejects.toMatchObject({ code: 'engine-gone' });
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(t.pieces).toEqual([]);
    }
  );

  it('sets no timer without waitsAfterStops: the command line program has none', async () => {
    const timers = [jest.spyOn(globalThis, 'setTimeout'), jest.spyOn(globalThis, 'clearTimeout')];
    const t = new FakeTransport();
    t.values.in = bytesOf('in');
    const c = new BmClient(t);
    const read = () => c.request('in', undefined, 0, 2).result;
    await c.load(GRAPH);
    await c.edit({ setInput: { node: 'in', value: { text: 'eA==' } } });
    await read();
    const lost = read();
    t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 });
    await expect(lost).rejects.toMatchObject({ code: 'engine-gone' });
    await read();
    const calls = timers.map(timer => timer.mock.calls.length);
    timers.forEach(timer => timer.mockRestore());
    expect(calls).toEqual([0, 0]);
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

  it('takes the refusal of an engine without its graph and documents for a stop', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    await c.load(GRAPH);
    await c.docCreate('d', 'f1');
    const gone = { event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 } as const;
    // Sent as the engine ended, which the page hears of before the next one's answer
    t.refuse = cmd => {
      if (cmd.cmd !== 'docSave') return null;
      t.refuse = null;
      t.emit(gone);
      return { ok: false, error: { code: 'bad-command', message: 'no open document d' } };
    };
    await expect(c.docSave('d', { manifest: '{}' })).rejects.toMatchObject({ code: 'engine-gone' });
    t.commands = [];
    await c.docSave('d', { manifest: '{}' });
    expect(t.commands.map(x => x.cmd)).toEqual(['docOpen', 'docSave']);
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

  it('makes a document again only when its file has none, though no save has answered', async () => {
    const t = new FakeTransport();
    const c = new BmClient(t);
    /** What the engine says of the file at the next `docOpen` */
    let file: string | null = 'notContainer';
    t.refuse = ({ cmd }) =>
      cmd === 'docOpen' && file ? { ok: false, error: { code: 'document', reason: file } } : null;
    const sentAfterStop = async () => {
      t.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 });
      t.commands = [];
      await c.docInfo('d').catch(() => undefined);
      return t.commands.map(x => x.cmd);
    };
    await c.docCreate('d', 'f1');
    expect(await sentAfterStop()).toEqual(['docOpen', 'docCreate', 'docInfo']);
    // A part of the first save, with a file embedded that ends as a container does
    file = 'badDirectory';
    expect(await sentAfterStop()).toEqual(['docOpen', 'docCreate', 'docInfo']);
    file = 'ioError';
    expect(await sentAfterStop()).toEqual(['docOpen']);
    // A save was written, and its answer lost
    file = null;
    expect(await sentAfterStop()).toEqual(['docOpen', 'docInfo']);
    file = 'notContainer';
    expect(await sentAfterStop()).toEqual(['docOpen']);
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

describe('BmClient: what ends each engine', () => {
  const tick = (ms = 0) => jest.advanceTimersByTimeAsync(ms);
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  /**
   * `in` and `other` have their values, `long` its own after 30 s; an engine ends 1 ms after it's asked for
   * `b64`, while it does
   */
  async function deadly(waitsAfterStops = true, maxPiece?: number) {
    const t = new FakeTransport(maxPiece);
    for (const id of ['in', 'b64', 'other', 'long']) t.values[id] = bytesOf(id);
    const reasons: { reason: BmGoneReason } = { reason: 'crash' };
    const delay = (node: string, offset: number): number =>
      node === 'long' && !offset ? 30_000 : 0;
    const engine = { ...reasons, ends: true, stops: 0, ms: 1, delay };
    const cancelled = new Map<number, () => void>();
    t.cancel = rid => {
      t.cancels.push(rid);
      cancelled.get(rid)?.();
    };
    t.hold = async ({ node, rid, offset }) => {
      const isDone = await new Promise(resolve => {
        cancelled.set(rid, () => resolve(false));
        setTimeout(() => resolve(true), engine.delay(node, offset));
      });
      if (!isDone) return { ok: true, outcome: 'cancelled', state: 'cancelled' };
      await new Promise(resolve => setTimeout(resolve, node === 'b64' ? engine.ms : 0));
      if (node !== 'b64' || !engine.ends) return null;
      engine.stops++;
      t.emit({ event: 'engine', state: 'gone', reason: engine.reason, exitCode: 1, pid: 1 });
      return new Promise(() => undefined);
    };
    const c = new BmClient(t, { waitsAfterStops });
    const said: string[] = [];
    c.on(e => e.type === 'failing' && said.push(e.failing ? e.nodes.join(' ') : 'over'));
    const { in: input } = GRAPH.nodes;
    await c.load({ ...GRAPH, nodes: { ...GRAPH.nodes, other: input, long: input } });
    /** As a view: asked again 100 ms after a stop, or `late` ms. `now` is given up */
    const ask = (node: string, o: BmRequestOptions = {}, late = 100) => {
      const got = { says: '', stops: 0 };
      let r = c.request(node, undefined, 0, 9, o);
      const follow = () =>
        r.result.then(
          w => (got.says = new TextDecoder().decode(w.bytes)),
          (e: BmError) => {
            if (e.code !== 'engine-gone' || o.now) return (got.says = e.reason ?? e.code);
            got.stops++;
            return setTimeout(() => {
              r = c.request(node, undefined, 0, 9, o);
              void follow();
            }, late);
          }
        );
      void follow();
      return { got, cancel: () => r.cancel() };
    };
    return { t, c, said, ask, engine };
  }

  it('asks one at a time what an engine left unanswered, and names what ends the next', async () => {
    const { c, said, ask, engine } = await deadly();
    const all = ['in', 'b64', 'other'].map(node => ask(node));
    await tick(500);
    expect(all.map(a => a.got.says)).toEqual(['in', '', 'other']);
    expect([engine.stops, c.failing, said]).toEqual([2, true, ['b64']]);
    await tick(60_000);
    expect(engine.stops).toBe(2);
    // An edit is tried once: it stays said meanwhile
    await c.edit({ setBypass: { node: 'in', bypass: true } });
    await tick(500);
    expect([engine.stops, said]).toEqual([3, ['b64']]);
    engine.ends = false;
    await c.edit({ setBypass: { node: 'b64', bypass: true } });
    await tick(500);
    expect([all[1].got.says, c.failing, said]).toEqual(['b64', false, ['b64', 'over']]);
  });

  it('says nothing of one that is worked on for long', async () => {
    const { c, said, ask, engine } = await deadly();
    ask('b64');
    await tick(500);
    engine.ms = 10_000;
    c.resume();
    await tick(200);
    expect(said).toEqual(['b64']);
    await tick(300);
    expect([said, c.failing, c.pendingCount]).toEqual([['b64', 'over'], false, 1]);
  });

  it('asks for what an edit brings before what may work for long', async () => {
    const { t, c, ask } = await deadly();
    ask('b64');
    await tick(500);
    t.pieces = [];
    await c.edit({ setBypass: { node: 'in', bypass: true } });
    await tick(10);
    ask('other', { value: 'a new one' });
    await tick(500);
    expect(t.pieces.filter(p => !p.offset).map(p => p.node)).toEqual(['other', 'b64']);
  });

  it('gives up what works for long while others wait, and asks for it after them', async () => {
    const { t, c, said, ask, engine } = await deadly();
    const all = ['in', 'long', 'b64'].map(node => ask(node));
    await tick(2000);
    expect(all.map(a => a.got.says)).toEqual(['in', '', '']);
    expect([engine.stops, said, t.cancels.length]).toEqual([2, ['b64'], 1]);
    await tick(30_000);
    expect([all[1].got.says, engine.stops, t.cancels.length]).toEqual(['long', 2, 1]);
    expect(c.failing).toBe(true);
  });

  it('gives it up again when the cancel came before the engine had the request', async () => {
    const { t, c, said, ask } = await deadly();
    const cancel = t.cancel.bind(t);
    // The first ones are lost
    t.cancel = rid => (t.cancels.length < 2 ? t.cancels.push(rid) : cancel(rid));
    ask('long');
    ask('b64');
    await tick(3000);
    expect([said, c.failing]).toEqual([['b64'], true]);
    expect(new Set(t.cancels).size).toBe(1);
  });

  it('gives up its next piece, when the one before was answered in spite of the cancel', async () => {
    const { t, ask, engine } = await deadly(true, 2);
    engine.delay = (node, offset) => {
      if (node === 'long') return offset ? 30_000 : 900;
      return node === 'in' && !engine.stops ? 50 : 0;
    };
    const cancel = t.cancel.bind(t);
    t.cancel = rid => (rid === (t.cancels[0] ?? rid) ? t.cancels.push(rid) : cancel(rid));
    const all = ['long', 'in', 'b64'].map(node => ask(node));
    await tick(3000);
    expect(all.map(a => a.got.says)).toEqual(['', 'in', '']);
    await tick(60_000);
    expect(all.map(a => a.got.says)).toEqual(['long', 'in', '']);
  });

  it('says nothing of one that the user tries again until it has ended another engine', async () => {
    const { c, said, ask, engine } = await deadly();
    ask('b64');
    await tick(500);
    engine.ms = 200;
    c.tryAgain();
    expect([said, c.failing]).toEqual([['b64', 'over'], false]);
    await tick(150);
    expect([said, engine.stops]).toEqual([['b64', 'over'], 2]);
    await tick(300);
    expect([said, engine.stops]).toEqual([['b64', 'over', 'b64'], 3]);
    // A change elsewhere tries it once, and it stays said
    await c.edit({ setBypass: { node: 'in', bypass: true } });
    await tick(500);
    expect([said.length, engine.stops]).toEqual([3, 4]);
  });

  it('cancels again until the engine answers', async () => {
    const { t, c, ask } = await deadly();
    const cancel = t.cancel.bind(t);
    t.cancel = rid => (t.cancels.length < 2 ? t.cancels.push(rid) : cancel(rid));
    const long = ask('long');
    await tick(10);
    long.cancel();
    await tick(1000);
    expect([long.got.says, c.pendingCount, t.cancels.length]).toEqual(['cancelled', 0, 3]);
  });

  it('finds one that works for a while before it ends the engine, beside one that works for long', async () => {
    const { said, ask, engine } = await deadly();
    engine.ms = 2000;
    const [slow, long] = [ask('b64'), ask('long')];
    await tick(60_000);
    expect([slow.got.says, long.got.says, said, engine.stops]).toEqual(['', 'long', ['b64'], 2]);
  });

  it('tries it at once when the user asks, not for each edit, while another works for long', async () => {
    const { t, c, ask, engine } = await deadly();
    ask('b64');
    await tick(500);
    const long = ask('long');
    await tick(5000);
    await c.edit({ setBypass: { node: 'in', bypass: true } });
    await tick(5000);
    expect([engine.stops, t.cancels.length]).toEqual([2, 0]);
    c.resume();
    await tick(500);
    expect([engine.stops, t.cancels.length]).toEqual([3, 1]);
    await tick(31_000);
    expect([long.got.says, engine.stops]).toEqual(['long', 3]);
  });

  it('gives a quick one its turn, when what the user tries again waits for it behind a long one', async () => {
    const { t, c, ask, engine } = await deadly();
    ask('b64');
    await tick(500);
    // The engine works on one at a time, and on the long one first
    const works = new Set<number>();
    const hold = t.hold?.bind(t);
    const cancel = t.cancel.bind(t);
    t.cancel = rid => {
      works.delete(rid);
      cancel(rid);
    };
    t.hold = async req => {
      if (req.node === 'long') works.add(req.rid);
      await new Promise(resolve => setTimeout(resolve, 1));
      engine.delay = node => (node === 'long' || (node === 'in' && works.size) ? 30_000 : 0);
      return hold?.(req) ?? null;
    };
    for (const node of ['long', 'in']) ask(node, { value: 'a new one' });
    await tick(100);
    c.tryAgain();
    await tick(4000);
    expect(engine.stops).toBe(3);
  });

  it('ends one as cancelled that waits after it was given up', async () => {
    const { c, ask, engine } = await deadly();
    engine.ms = 2000;
    const [, long] = [ask('b64'), ask('long')];
    await tick(2500);
    long.cancel();
    await tick(1);
    expect(long.got.says).toBe('cancelled');
    await tick(5000);
    expect([c.failing, c.pendingCount]).toEqual([true, 1]);
  });

  it('starts no engine for a view that asks late, however late', async () => {
    const { c, ask, engine } = await deadly();
    ask('b64', {}, 2000);
    await tick(60_000);
    expect([engine.stops, c.failing]).toEqual([2, true]);
  });

  it('refuses it by hand while a view waits for it, and gives any other', async () => {
    const { t, c, ask, engine } = await deadly();
    ask('b64');
    await tick(500);
    const pieces = t.pieces.length;
    const [other, same] = [ask('in', { now: true }), ask('b64', { now: true })];
    await tick(500);
    expect([other.got.says, same.got.says]).toEqual(['in', 'held']);
    expect([t.pieces.length - pieces, engine.stops, c.failing]).toEqual([1, 2, true]);
  });

  it('takes its own refusal for no stop: the engine keeps its graph and its documents', async () => {
    const { t, c, ask } = await deadly();
    ask('b64');
    await tick(500);
    await c.docCreate('d', 'f1');
    ask('in', { now: true });
    await tick(500);
    t.commands = [];
    ask('b64', { now: true });
    ask('other', { now: true });
    await tick(500);
    await c.docSave('d', { manifest: '{}' });
    expect(t.commands.map(x => x.cmd)).toEqual(['docSave']);
  });

  it('says nothing more of an edit that ended the engines, once it was taken back', async () => {
    const { t, c } = await deadly();
    const command = t.command.bind(t);
    const gone = { event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: 1 } as const;
    t.command = cmd => {
      if (cmd.cmd !== 'edit') return command(cmd);
      t.emit(gone);
      return Promise.reject(new BmError('engine-gone', 'gone'));
    };
    const edit = { setBypass: { node: 'in', bypass: true } };
    for (let n = 0; n < 2; n++) await expect(c.edit(edit)).rejects.toThrow('gone');
    expect([c.graphHeld, c.failing]).toEqual([true, true]);
    c.resumeGraph();
    // The next engine has the last graph again: nothing is left to send
    await c.status(['in']);
    c.checkpoint(GRAPH, new Set());
    expect(c.failing).toBe(false);
  });

  it('says nothing of what only the user asked for by hand', async () => {
    const { c, said, ask, engine } = await deadly();
    for (let n = 0; n < 5; n++) {
      ask('b64', { now: true });
      await tick(100);
    }
    // Refused once two engines ended at it
    expect([engine.stops, said, c.failing]).toEqual([2, [], false]);
  });

  it('asks for another value of what ends each engine, whenever the one before did', async () => {
    const { c, said, ask, engine } = await deadly();
    const before = ask('b64', { value: 'before' });
    await tick(500);
    engine.ms = 100;
    c.tryAgain();
    await tick(50);
    // The engine has the change, and ends at the value before it all the same
    await c.edit({ setBypass: { node: 'b64', bypass: true } });
    await tick(60);
    before.cancel();
    engine.ends = false;
    const next = ask('b64', { value: 'next' });
    await tick(1000);
    expect([next.got.says, c.failing, said.at(-1), engine.stops]).toEqual([
      'b64',
      false,
      'over',
      3,
    ]);
  });

  it('is over once nobody asks for it', async () => {
    const { c, said, ask } = await deadly();
    const view = ask('b64');
    await tick(500);
    view.cancel();
    await tick();
    expect([view.got.says, c.failing, said]).toEqual(['cancelled', false, ['b64', 'over']]);
  });

  it('counts no engine that a Cancel ended', async () => {
    const { c, ask, engine } = await deadly();
    engine.reason = 'killed';
    ask('b64');
    await tick(1000);
    expect(engine.stops).toBeGreaterThan(5);
    expect(c.failing).toBe(false);
  });

  it('waits for nothing in a client that wasn’t made to', async () => {
    const { c, said, ask, engine } = await deadly(false);
    const view = ask('b64');
    await tick(1000);
    engine.ends = false;
    await tick(200);
    expect([view.got.says, c.failing, said]).toEqual(['b64', false, []]);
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
describe('an entry written into a file', () => {
  /** An engine that writes 10 bytes a step, of 25, from the document `at.home` */
  function engine() {
    const t = new FakeTransport();
    const at = { home: 'a' };
    t.refuse = ({ cmd, doc, at: from }) => {
      if (cmd !== 'docExport') return null;
      if (doc !== at.home) return { ok: false, error: { code: 'bad-command', message: 'closed' } };
      const written = Math.min(25, Number(from) + 10);
      return { ok: true, written, more: written < 25 } as unknown as BmPieceReply;
    };
    const asked = () => t.commands.map(({ doc, at: from }) => `${String(doc)} ${String(from)}`);
    return { t, at, asked, c: new BmClient(t) };
  }

  it('goes in steps, says each, and lets other commands go between them', async () => {
    const { t, c } = engine();
    const said: number[] = [];
    const progress = (written: number) => {
      said.push(written);
      if (said.length === 1) void c.docInfo('a');
    };
    expect(await c.docExport(() => 'a', 'e', null, 'f', { progress })).toBe(25);
    expect(said).toEqual([10, 20]);
    expect(t.commands.map(({ cmd }) => cmd)).toEqual([
      'docExport',
      'docInfo',
      'docExport',
      'docExport',
    ]);
  });

  it('goes on in the document that a save put the entry into', async () => {
    const { at, asked, c } = engine();
    const docs = ['a', 'a'];
    const docOf = () => docs.shift() ?? at.home;
    const progress = () => (at.home = 'b');
    expect(await c.docExport(docOf, 'e', null, 'f', { progress })).toBe(25);
    expect(asked()).toEqual(['a 0', 'a 10', 'b 10', 'b 20']);
  });

  it('stops at the next step, and at an error of the document that still has it', async () => {
    const { at, asked, c } = engine();
    const stop = new AbortController();
    const watch = { signal: stop.signal, progress: () => stop.abort(new Error('enough')) };
    await expect(c.docExport(() => 'a', 'e', null, 'f', watch)).rejects.toThrow('enough');
    expect(asked()).toEqual(['a 0']);
    at.home = 'gone';
    await expect(c.docExport(() => 'a', 'e', null, 'f')).rejects.toThrow('closed');
  });
});

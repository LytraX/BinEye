import { BmClient } from '../client/client';
import { BmError } from '../client/errors';
import type { BmClientEvent, BmEngineEvent, BmGraph } from '../client/types';
import { BM_WORKER_PROTOCOL, checkToWorker, type Json } from './protocol';
import { OWN_IDS, WorkerTransport } from './transport';

/** A worker that answers like the engine's, scripted by the test; never a real thread */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  received: Json[] = [];
  terminated = false;
  /** Holds the replies to requests until the test lets them go */
  holdRequests = false;
  held: Json[] = [];
  /** Holds the replies to commands too (an edit waiting behind a long slice) */
  holdCommands = false;
  heldCommands: Json[] = [];
  /** Never answers a file */
  holdFiles = false;
  /** The hello's answer */
  helloReply: Json = { ok: true, protocol: BM_WORKER_PROTOCOL };
  generation = 0;

  constructor() {
    FakeWorker.all.push(this);
  }

  postMessage(m: Json): void {
    // Everything the transport sends is a well-formed message
    expect(checkToWorker(m)).toBeNull();
    this.received.push(m);
    queueMicrotask(() => this.answer(m));
  }

  terminate(): void {
    this.terminated = true;
  }

  send(m: Json, transfer?: ArrayBuffer): void {
    if (this.terminated) return;
    this.onmessage?.({ data: transfer ? { ...m, bytes: transfer } : m } as MessageEvent);
  }

  reply(id: number, reply: Json, bytes?: ArrayBuffer): void {
    this.send({ t: 'reply', id, reply }, bytes);
  }

  private answer(m: Json): void {
    const id = m.id as number;
    switch (m.t) {
      case 'hello':
        this.reply(id, this.helloReply);
        return;
      case 'command': {
        if (this.holdCommands) {
          this.heldCommands.push(m);
          return;
        }
        this.answerCommand(m);
        return;
      }
      case 'file':
        if (this.holdFiles) return;
        this.reply(id, { ok: true, size: (m.source as Blob | undefined)?.size ?? 0 });
        return;
      case 'request':
        if (this.holdRequests) {
          this.held.push(m);
          return;
        }
        this.answerRequest(m);
        return;
      case 'write':
        return;
      case 'cancel':
        this.reply(id, { ok: true, found: true });
        return;
      default:
        this.reply(id, { ok: true });
    }
  }

  answerCommand(m: Json): void {
    const cmd = (m.cmd as Json).cmd;
    if (cmd === 'load' || cmd === 'edit')
      this.reply(m.id as number, { ok: true, generation: ++this.generation });
    else this.reply(m.id as number, { ok: true });
  }

  answerRequest(m: Json): void {
    const n = m.length as number;
    const bytes = new Uint8Array(n).fill(7).buffer;
    this.reply(
      m.id as number,
      { ok: true, outcome: 'value', state: 'done', length: n, size: n },
      bytes
    );
  }
}

const flush = (): Promise<void> => new Promise(r => setTimeout(r, 0));

function makeTransport(o: Partial<ConstructorParameters<typeof WorkerTransport>[0]> = {}) {
  return new WorkerTransport({
    createWorker: () => new FakeWorker() as unknown as Worker,
    glue: 'https://example.test/bm-engine.mjs',
    wasm: new ArrayBuffer(64),
    ...o,
  });
}

const graph: BmGraph = {
  nodes: {
    in: { type: 'input', value: { file: 'f1' } },
    rev: { type: 'op', op: 'bytes.order.reverse' },
  },
  wires: [{ from: 'in.out', to: 'rev.in' }],
};

beforeEach(() => {
  FakeWorker.all = [];
});

describe('WorkerTransport', () => {
  it('starts its worker lazily, with the hello first: the protocol, the budget, a copy of the wasm', async () => {
    const t = makeTransport();
    expect(FakeWorker.all).toHaveLength(0);
    const events: BmEngineEvent[] = [];
    t.onEvent(e => events.push(e));
    const r = await t.command({ cmd: 'stats' });
    expect(r.ok).toBe(true);
    const w = FakeWorker.all[0];
    expect(w.received[0].t).toBe('hello');
    expect(w.received[0].protocol).toBe(BM_WORKER_PROTOCOL);
    expect(w.received[0].budget).toBe(448 << 20);
    expect(w.received[1].t).toBe('command');
    expect(events).toEqual([
      expect.objectContaining({ event: 'engine', state: 'started', pid: 1 }),
    ]);
    expect(t.kind).toBe('worker');
    expect(t.pid).toBe(1);
  });

  it("numbers its own messages apart from the client's request ids, so neither takes the other's reply", async () => {
    const t = makeTransport();
    await t.command({ cmd: 'stats' });
    const w = FakeWorker.all[0];
    // An edit waits behind a long slice, and the client asks a window meanwhile, under its own
    // request ids (1, 2, 3...): the second must never take the first's id and waiter
    w.holdCommands = true;
    w.holdRequests = true;
    const edit = t.command({ cmd: 'edit', edit: { setParam: {} } });
    await flush();
    const pieces = [1, 2, 3, 4].map(rid => t.piece({ rid, node: 'rev', offset: 0, length: 3 }));
    await flush();
    for (const m of w.held.splice(0)) w.answerRequest(m);
    for (const p of pieces) expect(Array.from((await p).bytes)).toEqual([7, 7, 7]);
    for (const m of w.heldCommands.splice(0)) w.answerCommand(m);
    expect(await edit).toEqual({ ok: true, generation: 1 });
    const own = w.received.filter(m => m.t !== 'request');
    expect(own.every(m => (m.id as number) >= OWN_IDS)).toBe(true);
    expect(w.received.filter(m => m.t === 'request').map(m => m.id)).toEqual([1, 2, 3, 4]);
  });

  it("gives a window's bytes from the transferred buffer", async () => {
    const t = makeTransport();
    const { reply, bytes } = await t.piece({ rid: 10, node: 'rev', offset: 0, length: 5 });
    expect(reply.outcome).toBe('value');
    expect(Array.from(bytes)).toEqual([7, 7, 7, 7, 7]);
  });

  it("sends a write as the engine's own request, cancelled by the same id", async () => {
    const t = makeTransport();
    const into = { file: 'f1', at: 3, last: false };
    const writing = t.write({ rid: 5, node: 'rev', offset: 3, length: 20 << 20, ...into });
    await flush();
    const w = FakeWorker.all[0];
    expect(w.received.find(m => m.t === 'write')).toEqual({
      ...{ t: 'write', id: 5, node: 'rev', offset: 3, length: 20 << 20 },
      ...into,
    });
    t.cancel(5);
    expect(w.received.find(m => m.t === 'cancel')).toMatchObject({ rid: 5 });
    w.reply(5, { ok: true, outcome: 'cancelled', state: 'cancelled' });
    expect(await writing).toMatchObject({ outcome: 'cancelled' });
  });

  it('refuses paths: the web reads only files the user gave', async () => {
    const t = makeTransport();
    await expect(t.openFile('/etc/passwd')).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('a fatal message ends the worker: "gone" first, then every pending call with engine-gone', async () => {
    const t = makeTransport();
    await t.command({ cmd: 'stats' });
    const w = FakeWorker.all[0];
    w.holdRequests = true;
    const order: string[] = [];
    t.onEvent(e => {
      if (e.event === 'engine' && e.state === 'gone') order.push(`gone:${e.reason}`);
    });
    const p = t.piece({ rid: 20, node: 'rev', offset: 0, length: 4 }).then(r => {
      order.push('reply');
      return r;
    });
    await flush();
    w.send({ t: 'fatal', reason: 'crash', message: 'RuntimeError: unreachable' });
    const { reply } = await p;
    expect(order).toEqual(['gone:crash', 'reply']);
    expect(reply.ok).toBe(false);
    expect(reply.error).toMatchObject({ code: 'engine-gone', reason: 'crash' });
    expect(w.terminated).toBe(true);
    expect(t.pid).toBe(0);
  });

  it('a file being opened as the engine ends was not refused: the engine is gone', async () => {
    const t = makeTransport();
    await t.command({ cmd: 'stats' });
    const [w] = FakeWorker.all;
    w.holdFiles = true;
    const opened = t.openFile(new Blob(['abcd']));
    await flush();
    w.send({ t: 'fatal', reason: 'crash', message: 'trap' });
    await expect(opened).rejects.toMatchObject({ code: 'engine-gone', reason: 'crash' });
  });

  it('the next call starts a new worker, and gives it the files again before anything else', async () => {
    const t = makeTransport();
    const file = await t.openFile(new Blob(['abcd']));
    expect(file).toEqual({ file: 'f1', size: 4, writable: false });
    FakeWorker.all[0].onerror?.({
      message: 'boom',
      preventDefault: () => undefined,
    } as unknown as ErrorEvent);
    await t.command({ cmd: 'stats' });
    const w2 = FakeWorker.all[1];
    expect(w2.received.map(m => m.t)).toEqual(['hello', 'file', 'command']);
    expect(w2.received[1].file).toBe('f1');
    expect(t.pid).toBe(2);
  });

  it('opens a save target writable, says so to the worker, and again to a new one', async () => {
    const t = makeTransport();
    // A handle standing for an OPFS scratch file, sent by its path in the private file system
    const handle = {
      kind: 'file',
      name: 'export-1',
      fn: () => 0,
    } as unknown as FileSystemFileHandle;
    const root = { resolve: () => Promise.resolve(['docs', 'export-1']) };
    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: { getDirectory: () => Promise.resolve(root) },
    });
    const file = await t
      .openFile(handle, { saveTarget: true })
      .finally(() => Reflect.deleteProperty(navigator, 'storage'));
    expect(file).toMatchObject({ file: 'f1', writable: true });
    const sent = FakeWorker.all[0].received.find(m => m.t === 'file');
    expect(sent).toMatchObject({
      opfsPath: ['docs', 'export-1'],
      writable: true,
      saveTarget: true,
    });
    await expect(t.openFile(new Blob(['x']), { saveTarget: true })).rejects.toThrow('read-only');
    FakeWorker.all[0].onerror?.({
      message: 'boom',
      preventDefault: () => undefined,
    } as unknown as ErrorEvent);
    await t.command({ cmd: 'stats' });
    expect(FakeWorker.all[1].received[1]).toMatchObject({ file: 'f1', saveTarget: true });
  });

  it("a cancel the worker doesn't take up in time ends the worker (terminate, the last resort)", async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    try {
      const t = makeTransport({ cancelDeadlineMs: 500 });
      const started = t.command({ cmd: 'stats' });
      await jest.advanceTimersByTimeAsync(1);
      await started;
      const w = FakeWorker.all[0];
      w.holdRequests = true;
      // A worker stuck in a slice: it answers nothing, the cancel included
      w.postMessage = (m: Json) => {
        w.received.push(m);
        if (m.t === 'request') w.held.push(m);
      };
      const p = t.piece({ rid: 30, node: 'rev', offset: 0, length: 4 });
      await jest.advanceTimersByTimeAsync(1);
      t.cancel(30);
      expect(w.received.at(-1)).toMatchObject({ t: 'cancel', rid: 30 });
      // A view's cancel only waits its turn: the work it waits behind isn't the user's to lose
      await jest.advanceTimersByTimeAsync(5000);
      expect(w.terminated).toBe(false);
      t.enforceCancels();
      await jest.advanceTimersByTimeAsync(499);
      expect(w.terminated).toBe(false);
      await jest.advanceTimersByTimeAsync(2);
      const { reply } = await p;
      expect(w.terminated).toBe(true);
      expect(reply.error).toMatchObject({ code: 'engine-gone', reason: 'killed' });
    } finally {
      jest.useRealTimers();
    }
  });

  it('ends a busy worker once the user cancels, though the client sends its cancel again', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    try {
      const t = makeTransport();
      const c = new BmClient(t, { waitsAfterStops: true });
      const loaded = c.load(graph);
      await jest.advanceTimersByTimeAsync(1);
      await loaded;
      const w = FakeWorker.all[0];
      w.postMessage = (m: Json) => void w.received.push(m);
      const r = c.request('rev', undefined, 0, 4);
      const end = r.result.catch((e: BmError) => e.code);
      await jest.advanceTimersByTimeAsync(2000);
      r.cancel();
      c.enforceCancels();
      await jest.advanceTimersByTimeAsync(999);
      expect(w.received.filter(m => m.t === 'cancel').length).toBeGreaterThan(1);
      expect(w.terminated).toBe(false);
      await jest.advanceTimersByTimeAsync(2);
      expect(w.terminated).toBe(true);
      expect(['cancelled', 'engine-gone']).toContain(await end);
      c.dispose();
    } finally {
      jest.useRealTimers();
    }
  });

  it('a cancel only just sent as the deadline comes ends nothing', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    try {
      const t = makeTransport({ cancelDeadlineMs: 500 });
      const started = t.command({ cmd: 'stats' });
      await jest.advanceTimersByTimeAsync(1);
      await started;
      const w = FakeWorker.all[0];
      w.holdRequests = true;
      t.enforceCancels();
      void t.piece({ rid: 32, node: 'rev', offset: 0, length: 4 });
      await jest.advanceTimersByTimeAsync(490);
      t.cancel(32);
      await jest.advanceTimersByTimeAsync(1000);
      expect(w.terminated).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a cancel the worker takes up in time leaves it running', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    try {
      const t = makeTransport({ cancelDeadlineMs: 500 });
      const started = t.command({ cmd: 'stats' });
      await jest.advanceTimersByTimeAsync(1);
      await started;
      const w = FakeWorker.all[0];
      w.holdRequests = true;
      const p = t.piece({ rid: 31, node: 'rev', offset: 0, length: 4 });
      await jest.advanceTimersByTimeAsync(1);
      t.cancel(31);
      t.enforceCancels();
      await jest.advanceTimersByTimeAsync(1);
      w.reply(31, { ok: true, outcome: 'cancelled', state: 'cancelled' });
      const { reply } = await p;
      expect(reply.outcome).toBe('cancelled');
      await jest.advanceTimersByTimeAsync(1000);
      expect(w.terminated).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('a worker of another protocol version refuses the hello: the call fails, the next one tries again', async () => {
    let first = true;
    const t = makeTransport({
      createWorker: () => {
        const w = new FakeWorker();
        if (first) w.helloReply = { ok: false, error: { code: 'protocol', message: 'v2' } };
        first = false;
        return w as unknown as Worker;
      },
    });
    const err = await t.command({ cmd: 'stats' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(BmError);
    expect(err).toMatchObject({ code: 'engine-gone', reason: 'protocol' });
    expect(FakeWorker.all[0].terminated).toBe(true);
    expect((await t.command({ cmd: 'stats' })).ok).toBe(true);
  });

  describe('with the locks of the origin', () => {
    const asked = new Map<string, () => unknown>();
    const locks = {
      request: (name: string, grant: () => unknown) => {
        asked.set(name, grant);
        return Promise.resolve();
      },
    };
    const named = () => {
      const w = new FakeWorker();
      w.helloReply = { ...w.helloReply, folder: `folder-${FakeWorker.all.length}` };
      return w as unknown as Worker;
    };
    beforeEach(() => {
      asked.clear();
      Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
    });
    afterEach(() => Reflect.deleteProperty(navigator, 'locks'));

    it('knows by the freed lock that the browser ended the worker', async () => {
      const t = makeTransport({ createWorker: named });
      await t.command({ cmd: 'stats' });
      const events: BmEngineEvent[] = [];
      t.onEvent(e => events.push(e));
      FakeWorker.all[0].holdRequests = true;
      const lost = t.piece({ rid: 1, node: 'rev', offset: 0, length: 3 });
      await flush();
      asked.get('folder-1')?.();
      expect((await lost).reply.error).toMatchObject({ code: 'engine-gone', reason: 'crash' });
      expect(events).toEqual([expect.objectContaining({ state: 'gone', reason: 'crash' })]);
      expect((await t.command({ cmd: 'stats' })).ok).toBe(true);
      expect(FakeWorker.all).toHaveLength(2);
    });

    it('hears nothing new in the lock of a worker that it ended itself', async () => {
      const t = makeTransport({ createWorker: named });
      await t.command({ cmd: 'stats' });
      t.kill();
      await t.command({ cmd: 'stats' });
      const events: BmEngineEvent[] = [];
      t.onEvent(e => events.push(e));
      asked.get('folder-1')?.();
      expect(events).toEqual([]);
      expect((await t.command({ cmd: 'stats' })).ok).toBe(true);
      expect(FakeWorker.all).toHaveLength(2);
    });
  });

  it("a worker that can't start is no engine at all only if none ever ran", async () => {
    const refusal = { ok: false, error: { code: 'failed', message: 'no memory' } };
    let refuses = true;
    const t = makeTransport({
      createWorker: () => {
        const w = new FakeWorker();
        if (refuses) w.helloReply = refusal;
        return w as unknown as Worker;
      },
    });
    const start = () => t.command({ cmd: 'stats' }).catch((e: unknown) => e);
    expect(await start()).toMatchObject({ code: 'unavailable' });
    refuses = false;
    expect(await start()).toMatchObject({ ok: true });
    t.kill();
    refuses = true;
    expect(await start()).toMatchObject({ code: 'engine-gone', reason: 'start' });
    refuses = false;
    expect(await start()).toMatchObject({ ok: true });
  });

  it('a worker that ends as it starts is an engine that stopped', async () => {
    const t = makeTransport();
    const start = t.command({ cmd: 'stats' }).catch((e: unknown) => e);
    const event = { message: 'x', preventDefault: () => undefined } as ErrorEvent;
    FakeWorker.all[0].onerror?.(event);
    expect(await start).toMatchObject({ code: 'engine-gone' });
    expect(FakeWorker.all[0].terminated).toBe(true);
    expect((await t.command({ cmd: 'stats' })).ok).toBe(true);
  });

  it("answers a hostile message's reply, or nothing when it has no id (raw, the self-test's)", async () => {
    const t = makeTransport();
    await t.command({ cmd: 'stats' });
    const w = FakeWorker.all[0];
    w.postMessage = (m: Json) => {
      w.received.push(m);
      const bad = checkToWorker(m);
      if (bad && typeof m === 'object' && m && typeof m.id === 'number')
        queueMicrotask(() =>
          w.reply(m.id as number, { ok: false, error: { code: 'bad-command', message: bad } })
        );
    };
    expect(await t.raw({ t: 'request', id: 99, node: 5 })).toMatchObject({ ok: false });
    expect(await t.raw('a string', 20)).toBeNull();
  });
});

describe('BmClient over the worker transport', () => {
  it("after a worker's death, sends the new worker the graph and the edits once, then the request", async () => {
    const t = makeTransport();
    const client = new BmClient(t);
    const events: BmClientEvent[] = [];
    client.on(e => events.push(e));
    await client.openFile(new Blob(['abcd']));
    await client.load(graph);
    await client.edit({ setParam: { node: 'rev', param: 'unit', value: 1 } });
    FakeWorker.all[0].send({ t: 'fatal', reason: 'crash', message: 'trap' });
    const w = await client.request('rev', undefined, 0, 4).result;
    expect(Array.from(w.bytes)).toEqual([7, 7, 7, 7]);
    const w2 = FakeWorker.all[1];
    expect(w2.received.map(m => (m.t === 'command' ? (m.cmd as Json).cmd : m.t))).toEqual([
      'hello',
      'file',
      'load',
      'edit',
      'request',
    ]);
    expect(events.filter(e => e.type === 'restart')).toHaveLength(1);
    expect(events.find(e => e.type === 'engine-gone')).toMatchObject({ reason: 'crash' });
    // No second replay on the next call
    await client.request('rev', undefined, 0, 4).result;
    expect(
      w2.received.filter(m => m.t === 'command' && (m.cmd as Json).cmd === 'load')
    ).toHaveLength(1);
  });

  it('a pending request ends with engine-gone (killed) when the page terminates the worker', async () => {
    const t = makeTransport();
    const client = new BmClient(t);
    await client.load(graph);
    FakeWorker.all[0].holdRequests = true;
    const r = client.request('rev', undefined, 0, 4);
    await flush();
    t.kill();
    await expect(r.result).rejects.toMatchObject({ code: 'engine-gone', reason: 'killed' });
  });
});

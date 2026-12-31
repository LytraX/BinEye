/**
 * An engine for the model tests, behind the client's real transport interface, with a queue each way that
 * holds the messages back by a seed. A value is the hash of all it's worked out from, so two graphs give a
 * node the same bytes only when it has the same value in both.
 *
 * What it does with edits, requests, cancels and statuses is what `evaluator.cpp` and `EngineMain.cpp` do:
 * an edit is one new graph; a request whose node's value the edit changed ends `stale`; a value made once is
 * kept; the statuses are the whole graph's, now and then while something runs, and once as it stops.
 */
import type {
  BmChain,
  BmEdit,
  BmEngineEvent,
  BmGraph,
  BmNodeStatus,
  BmPieceReply,
  BmPieceRequest,
  BmTransport,
  BmWire,
} from '@shared/tools/bitsmixer/client/types';
import type { Rng } from '@/bitsmixer/stores/rng-test-utils';
import { applyEdits } from './graph-glue';
import { graphValueHash } from './value-keys';

type Json = Record<string, unknown>;
type Value = { bytes: string } | { error: string; node: string };

/** A key that the model's ops refuse, so their node has an error */
export const BAD_KEY = 'ff';
/** The error of a node without a wire, and of those after it */
export const NO_INPUT = 'noInput';
/** A key that DES calls weak */
export const WEAK_KEY = '0101010101010101';
/** A key that ends the engine that works on it */
export const DEADLY_KEY = 'dead';

const GONE = { ok: false, error: { code: 'engine-gone', reason: 'crash', message: 'the end' } };

const split = (end: string) => {
  const dot = end.lastIndexOf('.');
  return [end.slice(0, dot), end.slice(dot + 1)] as const;
};

/**
 * The outputs that a view reads as what they are, by the input's value: the encoding a Detect encoding
 * finds, always one, and how many rows of a Check failed; null for any other
 */
function meant(op: string, input: string, out: string): string | null {
  const odd = input.charCodeAt(0) % 2;
  if (op === 'text.encoding.detect') {
    if (out === 'found') return '\x01';
    if (out === 'encoding') return odd ? 'utf-16le' : 'utf-8';
  }
  return op === 'math.logic.checks' && out === 'failures' ? String.fromCharCode(1 + odd) : null;
}

/**
 * A node's value by its path, worked out from the graph alone; null where there's no such node.
 * `through` is told the path of each node whose value that takes, and the value
 */
export function valueIn(
  graph: BmGraph,
  path: string,
  port = 'out',
  through?: (path: string, value: Value) => void
): Value | null {
  interface Level {
    prefix: string;
    nodes: BmChain['nodes'];
    wires: readonly BmWire[];
    instance?: { level: Level; id: string };
    chain?: BmChain;
  }
  const top: Level = { prefix: '', nodes: graph.nodes, wires: graph.wires ?? [] };
  const into = (level: Level, id: string) => level.wires.filter(w => split(w.to)[0] === id);
  const at = (level: Level, id: string, out: string): Value | null => {
    const value = made(level, id, out);
    if (value) through?.(level.prefix + id, value);
    return value;
  };
  const made = (level: Level, id: string, out: string): Value | null => {
    const node = level.nodes[id];
    if (!node) return null;
    if (node.type === 'chainInput') {
      const from = level.instance;
      const wire = from && into(from.level, from.id).find(w => split(w.to)[1] === node.port);
      if (!wire) return { error: NO_INPUT, node: id };
      const [source, end] = split(wire.from);
      return at(from.level, source, end);
    }
    if (node.type === 'input') return { bytes: graphValueHash(JSON.stringify(node.value)) };
    if (node.type === 'chain') {
      const inner = inside(level, id);
      const end = inner?.chain?.outputs.find(o => o.port === out || out === 'out')?.from;
      return inner && end ? at(inner, ...split(end)) : null;
    }
    const inputs = into(level, id)
      .map(w => [split(w.to)[1], at(level, ...split(w.from))] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1));
    if (!inputs.length) return { error: NO_INPUT, node: id };
    for (const [, value] of inputs) if (value && 'error' in value) return value;
    if (node.bypass) return inputs[0][1];
    const key = node.params?.key;
    if (typeof key === 'object' && key.hex === BAD_KEY) return { error: 'badKey', node: id };
    if (out === 'weakKey')
      return { bytes: typeof key === 'object' && key.hex === WEAK_KEY ? '\x01' : '\x00' };
    const input = inputs[0][1];
    const says = input && 'bytes' in input ? meant(node.op, input.bytes, out) : null;
    if (says !== null) return { bytes: says };
    const hash = graphValueHash(JSON.stringify([node.op, node.params ?? {}, inputs, out]));
    // A line index has 4 bytes for each block of its value, and every value here is one block
    return { bytes: node.op.endsWith('.lines.index') ? hash.slice(0, 4) : hash };
  };
  const inside = (level: Level, id: string): Level | null => {
    const node = level.nodes[id];
    const chain = node?.type === 'chain' ? graph.chains?.[node.chain] : undefined;
    return chain
      ? {
          prefix: `${level.prefix}${id}/`,
          nodes: chain.nodes,
          wires: chain.wires,
          instance: { level, id },
          chain,
        }
      : null;
  };
  let level = top;
  const ids = path.split('/');
  for (const id of ids.slice(0, -1)) {
    const next = inside(level, id);
    if (!next) return null;
    level = next;
  }
  return at(level, ids[ids.length - 1], port);
}

interface Ticket {
  rid: number;
  request: BmPieceRequest;
  key: string;
  /** The slices left until its value is made */
  left: number;
}

/** How the messages of a route come, as the hosts' do */
export interface Route {
  /** The longest a message waits, in ms */
  delay: number;
  /**
   * The desktop's: a window is asked and answered beside the commands. It can wait for a free place in the
   * shared memory, so an edit made after it reaches the engine first
   */
  beside: boolean;
  /** Now and then a message waits this long, as on a computer with too much to do */
  stall: number;
  /** The most slices a value takes, a slice being 1 ms */
  work: number;
  /** The fewest it takes */
  least?: number;
}

export class ModelTransport implements BmTransport {
  readonly kind = 'model';
  readonly maxPiece = 1 << 20;
  route: Route = { delay: 0, beside: false, stall: 0, work: 0 };
  private graph: BmGraph = { nodes: {} };
  private generation = 0;
  private readonly made = new Set<string>();
  private readonly tickets = new Map<number, Ticket>();
  private readonly listeners = new Set<(e: BmEngineEvent) => void>();
  /** When the last message of each order went, so none overtakes another of the same */
  private readonly last = new Map<string, number>();
  private readonly answers = new Map<number, (r: BmPieceReply, bytes?: Uint8Array) => void>();
  private slicing = false;
  private statusAt = 0;
  /** Nothing ends it any more */
  isSafe = false;
  /** Messages under way */
  crossing = 0;
  /** The engine, by its number, and whether one runs: a call starts the next */
  engine = 1;
  private runs = true;
  /** The end of each command that has no answer yet */
  private readonly commands = new Set<() => void>();

  constructor(public rng: Rng) {}

  get quiet(): boolean {
    return this.crossing === 0 && this.tickets.size === 0;
  }

  /** Every value made is dropped: the next request makes it again */
  forget(): void {
    this.made.clear();
  }

  /** Whether the engine worked a node's value out */
  hasMade(node: string): boolean {
    const key = this.keyOf(node);
    return key !== null && this.made.has(key);
  }

  get engineGraph(): BmGraph {
    return this.graph;
  }

  private emit(e: BmEngineEvent): void {
    for (const l of [...this.listeners]) l(e);
  }

  private begin(): void {
    if (this.runs) return;
    this.runs = true;
    this.engine++;
    const { engine } = this;
    this.emit({ event: 'engine', state: 'started', pid: engine, startMs: 0, starts: engine });
  }

  /** The engine ends, with all it had and all it was asked */
  private stop(): void {
    this.runs = false;
    this.graph = { nodes: {} };
    this.generation = 0;
    this.made.clear();
    this.tickets.clear();
    this.emit({ event: 'engine', state: 'gone', reason: 'crash', exitCode: 1, pid: this.engine });
    for (const end of [...this.commands]) end();
    for (const answer of [...this.answers.values()]) answer(GONE as BmPieceReply);
    this.answers.clear();
  }

  private carry(order: string, after: string | null, act: () => void): void {
    const { delay, stall } = this.route;
    const wait = stall && this.rng.int(12) === 0 ? this.rng.int(stall) : this.rng.int(delay + 1);
    const now = performance.now();
    const when = Math.max(
      now + wait,
      this.last.get(order) ?? 0,
      after === null ? 0 : (this.last.get(after) ?? 0)
    );
    this.last.set(order, when);
    this.crossing++;
    const { engine } = this;
    setTimeout(() => {
      this.crossing--;
      if (this.runs && engine === this.engine) act();
    }, when - now);
  }

  command(cmd: Json): Promise<Json> {
    this.begin();
    return new Promise(resolve => {
      const settle = (reply: Json) => {
        this.commands.delete(end);
        resolve(reply);
      };
      const end = () => settle(GONE);
      this.commands.add(end);
      this.carry('commands', this.route.beside ? null : 'windows', () => {
        const reply = this.run(cmd);
        this.carry('replies', null, () => settle(reply));
      });
    });
  }

  secrets(_rid: number, cmd: Json): Promise<Json> {
    return this.command(cmd);
  }

  private run(cmd: Json): Json {
    if (cmd.cmd === 'load') return this.take(cmd.graph as BmGraph);
    if (cmd.cmd === 'edit') {
      const edits = cmd.edits ? (cmd.edits as BmEdit[]) : [cmd.edit as BmEdit];
      return this.take(applyEdits(this.graph, edits));
    }
    if (cmd.cmd === 'status') return { ok: true, ...this.status(cmd.nodes as string[]) };
    if (cmd.cmd === 'cancelNode') {
      const node = String(cmd.node);
      for (const t of [...this.tickets.values()])
        if (t.request.node === node || t.request.node.startsWith(`${node}/`)) this.cancelNow(t.rid);
    }
    return { ok: true };
  }

  private keyOf(node: string, port?: string): string | null {
    const value = valueIn(this.graph, node, port);
    return value && JSON.stringify(value);
  }

  /** A request's node and those before it, which run with it, with the values they give */
  private of({ request: { node, port } }: Ticket): [path: string, key: string][] {
    const nodes: [string, string][] = [];
    valueIn(this.graph, node, port, (path, value) => nodes.push([path, JSON.stringify(value)]));
    return nodes;
  }

  private take(graph: BmGraph): Json {
    this.graph = JSON.parse(JSON.stringify(graph)) as BmGraph;
    this.generation++;
    for (const t of [...this.tickets.values()]) {
      if (this.keyOf(t.request.node, t.request.port) === t.key) continue;
      this.tickets.delete(t.rid);
      this.answer(t.rid, { ok: true, outcome: 'stale', state: 'stale' });
    }
    return { ok: true, generation: this.generation };
  }

  piece(req: BmPieceRequest): Promise<{ reply: BmPieceReply; bytes: Uint8Array }> {
    this.begin();
    return new Promise(resolve => {
      this.answers.set(req.rid, (reply, bytes = new Uint8Array(0)) => resolve({ reply, bytes }));
      this.carry('windows', 'commands', () => this.ask(req));
    });
  }

  private ask(req: BmPieceRequest): void {
    const key = this.keyOf(req.node, req.port);
    if (key === null) {
      this.answer(req.rid, {
        ok: true,
        outcome: 'error',
        state: 'error',
        error: {
          key: 'engine.errors.graphUnknownNode',
          values: { node: req.node },
          node: req.node,
        },
      });
      return;
    }
    const { work, least = 0 } = this.route;
    const left = this.made.has(key) ? 0 : least + this.rng.int(work - least + 1);
    this.tickets.set(req.rid, { rid: req.rid, request: req, key, left });
    this.slice();
  }

  /** Whether a node of this path's level is the one that ends the engine */
  private isDeadly(path: string): boolean {
    const node = this.graph.nodes[path];
    const key = node?.type === 'op' ? node.params?.key : undefined;
    return !this.isSafe && typeof key === 'object' && key.hex === DEADLY_KEY;
  }

  private slice(): void {
    if (this.slicing) return;
    this.slicing = true;
    this.crossing++;
    setTimeout(() => {
      this.slicing = false;
      this.crossing--;
      for (const t of [...this.tickets.values()]) {
        if (t.left-- > 0) continue;
        if (this.of(t).some(([path]) => this.isDeadly(path))) return this.stop();
        this.tickets.delete(t.rid);
        for (const [, key] of this.of(t)) this.made.add(key);
        this.finish(t);
      }
      const now = performance.now();
      if (!this.tickets.size || now - this.statusAt >= 10) {
        this.statusAt = now;
        const e: BmEngineEvent = { event: 'status', ...this.status() };
        this.carry('replies', null, () => this.emit(e));
      }
      if (this.tickets.size) this.slice();
    }, 1);
  }

  private finish({ rid, request, key }: Ticket): void {
    const value = JSON.parse(key) as Value;
    if ('error' in value) {
      this.answer(rid, {
        ok: true,
        outcome: 'error',
        state: 'error',
        error: { key: `engine.errors.${value.error}`, values: {}, node: value.node },
      });
      return;
    }
    // A number value: an integer of 8 bits
    const all =
      value.bytes.length === 1 && request.port !== 'found'
        ? new Uint8Array([0, 0, 8, 0, value.bytes.charCodeAt(0)])
        : new TextEncoder().encode(value.bytes);
    const bytes = all.slice(request.offset, request.offset + request.length);
    this.answer(
      rid,
      { ok: true, outcome: 'value', state: 'done', length: bytes.length, size: all.length },
      bytes
    );
  }

  private answer(rid: number, reply: BmPieceReply, bytes?: Uint8Array): void {
    this.carry(this.route.beside ? 'answers' : 'replies', null, () => {
      this.answers.get(rid)?.(reply, bytes);
      this.answers.delete(rid);
    });
    this.slice();
  }

  private status(nodes = Object.keys(this.graph.nodes)) {
    // A value made before is answered without a run
    const running = new Set(
      [...this.tickets.values()].flatMap(t =>
        this.of(t).flatMap(([path, key]) => (this.made.has(key) ? [] : [path]))
      )
    );
    const of = (id: string): BmNodeStatus => {
      if (running.has(id)) return { state: 'running' };
      const key = this.keyOf(id);
      if (key === null || !this.made.has(key)) return { state: 'idle' };
      const value = JSON.parse(key) as Value;
      if (!('error' in value)) return { state: 'done' };
      return {
        state: 'error',
        error: { key: `engine.errors.${value.error}`, values: {}, node: value.node },
      };
    };
    return {
      generation: this.generation,
      nodes: Object.fromEntries(nodes.map(id => [id, of(id)])),
    };
  }

  private cancelNow(rid: number): void {
    if (this.tickets.delete(rid))
      this.answer(rid, { ok: true, outcome: 'cancelled', state: 'cancelled' });
  }

  cancel(rid: number): void {
    this.carry('windows', 'commands', () => this.cancelNow(rid));
  }

  write(): Promise<BmPieceReply> {
    return Promise.reject(new Error('the model writes no files'));
  }

  onEvent(listener: (e: BmEngineEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  dispose(): void {
    this.listeners.clear();
  }
}

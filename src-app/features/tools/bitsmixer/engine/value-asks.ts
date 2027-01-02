/**
 * Keeps a window asked of the engine to the value it was asked for (UI.md, "The runtime").
 *
 * The page files what it reads under the node's value key, and its keys change only once an edit
 * is synced. An answer names no value: one made while an edit was on its way may be of the graph
 * with it. The engine's graph changes only by what the sync sends, so the page knows every graph
 * a request can meet: a request counts while the node's key is the page's in all of them, and ends
 * as `stale` with the first where it isn't.
 *
 * What is asked of a node that the user cancelled waits until it isn't cancelled any more, and what
 * is asked while the page has no graph (another sheet is on its way to the engine, or was refused by
 * it) until it has one: nobody is to ask again and again meanwhile.
 */
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import type { BmGraph, BmRequest } from '@shared/tools/bitsmixer/client/types';
import { valueKeys, windowValueKey } from './value-keys';

/** A graph and its value keys, made when first asked for */
class KeyedGraph {
  private made: Record<string, string> | null = null;
  constructor(readonly graph: BmGraph | null) {}
  key(node: string, port: string | undefined): string | undefined {
    if (!this.graph) return undefined;
    this.made ??= valueKeys(this.graph);
    return windowValueKey(this.made, node, port);
  }
}

interface Ask {
  /** As the shown sheet names it; null once nobody waits: its asker gave up, or the sheet is another */
  shown: string | null;
  /** The engine's own names */
  node: string;
  port: string | undefined;
  key: string | undefined;
  /** Ends it as stale */
  end(): void;
  /** Withdraws the engine's request, and sends one again */
  hold(): void;
  go(): void;
  /** Nobody waits for it: ends it as cancelled when no request is out */
  leave(): void;
}

const NONE = new KeyedGraph(null);
let nextId = -1;

export class ValueAsks {
  /** The graph the page's keys are of */
  private page = NONE;
  /** The shown nodes that have no key on the page just now though the graph has one */
  private apart: ReadonlySet<string> = new Set();
  /** The last graph sent to the engine, taken or not */
  private engine = NONE;
  private readonly open = new Set<Ask>();
  /** Ends each ask that waits for the page to have a graph */
  private readonly early = new Set<(error: BmError) => void>();
  private cancelled: Readonly<Record<string, true>> = {};
  /** The shown nodes with a request that ended as stale since `pageHas` */
  readonly ended = new Set<string>();

  /** The engine is sent this graph, or has it still when it refused the last */
  engineGets(graph: BmGraph | null): void {
    this.engine = new KeyedGraph(graph);
    for (const ask of [...this.open])
      if (this.engine.key(ask.node, ask.port) !== ask.key) this.stale(ask);
  }

  /** The page's keys are this graph's, without those of the nodes `apart`; null: it has none */
  pageHas(graph: BmGraph | null, apart: ReadonlySet<string> = new Set()): void {
    this.page = graph === this.engine.graph ? this.engine : new KeyedGraph(graph);
    this.apart = apart;
    this.ended.clear();
    if (graph) for (const end of [...this.early]) end(staleError());
  }

  /** One that ends as stale once the page has a graph: its asker knows then what to ask */
  private askEarly(): BmRequest {
    let cancel!: () => void;
    const result = new Promise<never>((_resolve, reject) => {
      const end = (error: BmError) => {
        if (this.early.delete(end)) reject(error);
      };
      this.early.add(end);
      cancel = () => end(cancelledError());
    });
    result.catch(() => undefined);
    return { id: nextId--, result, cancel };
  }

  private stale(ask: Ask): void {
    this.open.delete(ask);
    if (ask.shown !== null) this.ended.add(ask.shown);
    ask.end();
  }

  /** A request of `node`'s value as the page has it, sent only when the engine has the same (`key`) */
  ask(
    shown: string,
    node: string,
    port: string | undefined,
    send: (key: string | undefined) => BmRequest
  ): BmRequest {
    if (!this.page.graph) return this.askEarly();
    const key = this.engine.key(node, port);
    if (this.apart.has(shown) || this.page.key(node, port) !== key) {
      this.ended.add(shown);
      const result = Promise.reject(staleError());
      // Asked and not yet waited for: not an unhandled failure
      result.catch(() => undefined);
      return { id: nextId--, result, cancel: () => undefined };
    }
    // Null while it waits: no request is out for it
    let request: BmRequest | null = null;
    let id: number | null = null;
    let ask!: Ask;
    let fail!: (error: BmError) => void;
    const result = new Promise<Awaited<BmRequest['result']>>((resolve, reject) => {
      const withdraw = () => {
        const sent = request;
        request = null;
        sent?.cancel();
      };
      fail = error => {
        this.open.delete(ask);
        reject(error);
        withdraw();
      };
      ask = {
        shown,
        node,
        port,
        key,
        end: () => fail(staleError()),
        hold: withdraw,
        leave: () => {
          ask.shown = null;
          if (!request) fail(cancelledError());
        },
        go: () => {
          if (request) return;
          const sent = send(key);
          request = sent;
          id ??= sent.id;
          // One that was withdrawn has nothing to say
          sent.result
            .finally(() => request === sent && this.open.delete(ask))
            .then(
              w => request === sent && resolve(w),
              e => request === sent && reject(e as Error)
            );
        },
      };
    });
    this.open.add(ask);
    if (!this.cancelled[shown]) ask.go();
    return {
      id: id ?? nextId--,
      result,
      cancel: () => {
        ask.leave();
        request?.cancel();
      },
    };
  }

  /**
   * The nodes the user cancelled. Whoever asks for something of them waits: one read left asking
   * would keep the work needed, and its end would take the cancellation back
   */
  cancels(cancelled: Readonly<Record<string, true>>): void {
    this.cancelled = cancelled;
    for (const ask of [...this.open]) {
      if (ask.shown === null) continue;
      if (cancelled[ask.shown]) ask.hold();
      else ask.go();
    }
  }

  /** Another sheet is shown, whose nodes can have the same names */
  leaves(): void {
    this.cancelled = {};
    for (const ask of [...this.open]) ask.leave();
    for (const end of [...this.early]) end(cancelledError());
  }
}

const staleError = () => new BmError('stale', 'the value is another one now');
const cancelledError = () => new BmError('cancelled', 'the request was cancelled');

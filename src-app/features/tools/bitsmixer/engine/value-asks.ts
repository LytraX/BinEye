/**
 * Keeps a window asked of the engine to the value it was asked for (UI.md, "The runtime").
 *
 * The page files what it reads under the node's value key, and its keys change only once an edit
 * is synced. An answer names no value: one made while an edit was on its way may be of the graph
 * with it. The engine's graph changes only by what the sync sends, so the page knows every graph
 * a request can meet: a request counts while the node's key is the page's in all of them, and ends
 * as `stale` with the first where it isn't.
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
  /** As the shown sheet names it */
  shown: string;
  /** The engine's own names */
  node: string;
  port: string | undefined;
  key: string | undefined;
  end(): void;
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
  }

  private stale(ask: Ask): void {
    this.open.delete(ask);
    this.ended.add(ask.shown);
    ask.end();
  }

  /** A request of `node`'s value as the page has it, sent only when the engine has the same */
  ask(shown: string, node: string, port: string | undefined, send: () => BmRequest): BmRequest {
    const key = this.engine.key(node, port);
    if (this.apart.has(shown) || this.page.key(node, port) !== key) {
      this.ended.add(shown);
      const result = Promise.reject(staleError());
      // Asked and not yet waited for: not an unhandled failure
      result.catch(() => undefined);
      return { id: nextId--, result, cancel: () => undefined };
    }
    const request = send();
    let ask!: Ask;
    const result = new Promise<Awaited<BmRequest['result']>>((resolve, reject) => {
      ask = {
        shown,
        node,
        port,
        key,
        end: () => {
          reject(staleError());
          request.cancel();
        },
      };
      request.result.then(resolve, reject).finally(() => this.open.delete(ask));
    });
    this.open.add(ask);
    return { id: request.id, result, cancel: () => request.cancel() };
  }
}

const staleError = () => new BmError('stale', 'the value is another one now');

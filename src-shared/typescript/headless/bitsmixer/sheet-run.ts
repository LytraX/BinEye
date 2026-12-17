/** One sheet of a document in the engine: the values of its views, and why one has none */
import type { BmGraph, BmNodeStatus } from '../../tools/bitsmixer/client/types';
import { cutLine, repeatLimitLine, type Cut } from '../../tools/bitsmixer/limit-text';
import { specOf } from '../../tools/bitsmixer/ops';
import { pinNodeId, recordJsonId } from '../../tools/bitsmixer/projection/hidden-ids';
import type { ReadSheet } from '../../tools/bitsmixer/projection/read-manifest';
import { MONITOR_IN, type BmEdge, type BmUiNode } from '../../tools/bitsmixer/projection/sheet';
import { QUERY_OP } from '../../tools/bitsmixer/record/record-facts';
import { documentNode, engineCommand, nodeFields } from '../host';
import type { NotRun, RunError, RunOutput, StoppedAt } from '../output';
import { NeedsPage, readValue, settleValue, ValueError } from './engine-value';
import { nodesBefore, type NodeBefore } from './nodes-before';
import { say } from '../texts';
import type { Sources } from './sources';
import { missingInput, projectGraph, wireSource, wireType } from './specs';

/** A view with no wire, and one whose wire brings nothing */
const NOT_WIRED = 'tools.bitsmixer.sidebar.noInput';
const NO_INPUT = 'tools.bitsmixer.strip.noInput';
const NO_NODE = 'engine.errors.graphUnknownNode';
/** A value that waits for another that never comes */
const NEVER_READY = 'cli.output.neverReady';

/** The node whose value a page gives (graph.ts: `pending`), if a node needs one */
export function pageNodeBefore(before: NodeBefore[]): string | undefined {
  for (const [path, node] of before)
    if (node.type === 'input' && 'pending' in node.value) return documentNode(path.split('/')[0]);
  return undefined;
}

function limitText(cut: Cut, repeat: BmNodeStatus['repeat']): string {
  return (
    repeatLimitLine(say, cut, repeat) ??
    (repeat?.stop === 'time'
      ? say('tools.bitsmixer.repeat.stop.time', { last: repeat.last ?? 0 })
      : cutLine(say, cut))
  );
}

/** Where a limit stopped a value that this node's is made from: it has only what came before */
function limitBefore(before: NodeBefore[]): StoppedAt | undefined {
  const paths = before.map(([path]) => path);
  const { nodes } = engineCommand({ cmd: 'status', nodes: paths });
  const states = nodes as Record<string, BmNodeStatus>;
  for (const path of paths) {
    const { cut, repeat } = states[path];
    if (cut)
      return {
        limit: cut.limit,
        value: cut.value,
        text: limitText(cut, repeat),
        ...nodeFields(path),
      };
  }
  return undefined;
}

/** One sheet in the engine, which holds one at a time, as the app's active one */
export class SheetRun {
  private readonly sheet: ReadSheet;
  private readonly sources: Sources;
  private readonly pins = new Map<string, RunError | null>();
  private readonly graph: BmGraph;

  /** Throws an `EngineRefusal` for a sheet the engine doesn't take */
  constructor(sheet: ReadSheet, sources: Sources) {
    this.sheet = sheet;
    this.sources = sources;
    let pinRead = false;
    const graph = this.load(() => (pinRead = true));
    // A Check says of a pin without a value that its row isn't checked: known once the pins ran
    this.graph = pinRead ? this.load((tree, pin) => this.pinError(tree, pin) === null) : graph;
  }

  private load(pinHasValue: (tree: string, pin: string) => boolean): BmGraph {
    const { sheet, sources } = this;
    const valueOf = (id: string | null) => (id === null ? null : (sources.values.get(id) ?? null));
    const graph = {
      ...projectGraph(sheet, valueOf, { pinHasValue }),
      ...(sheet.chains ? { chains: sheet.chains.graph } : {}),
    };
    engineCommand({ cmd: 'load', graph });
    return graph;
  }

  /** Why a Tree view's pin has no value; null for one that has, or that waits for a page */
  private pinError(tree: string, pin: string): RunError | null {
    const node = pinNodeId(tree, pin);
    const known = this.pins.get(node);
    if (known !== undefined) return known;
    let error: RunError | null = null;
    try {
      settleValue({ node, port: 'out' });
    } catch (caught) {
      if (!(caught instanceof ValueError || caught instanceof NeedsPage)) throw caught;
      if (caught instanceof ValueError) ({ error } = caught);
      // A pin whose path doesn't fit the tree's value: the sheet gives it no node in the engine
      if (error?.key === NO_NODE) error = { key: NO_INPUT, node: tree };
    }
    this.pins.set(node, error);
    return error;
  }

  /** The input of a node that has no value (ports.ts, `missingInput`) */
  private missing(node: string): string | null {
    return missingInput(
      this.sheet,
      node,
      new Set(),
      id => id !== null && this.sources.values.has(id),
      (tree, pin) => this.pinError(tree, pin) === null
    );
  }

  /** What gives a node's missing input no value: a source that can't be read, or a pin */
  private missingError(node: string): RunError {
    const none: RunError = { key: NO_INPUT, node };
    const { nodes, edges } = this.sheet;
    const seen = new Set<string>();
    for (let at = node; !seen.has(at); ) {
      seen.add(at);
      const port = this.missing(at);
      const found = nodes.find(n => n.id === at);
      const source = found && 'source' in found && found.source;
      const unread = source ? this.sources.unread.get(source) : undefined;
      if (unread) return { ...unread, node: at };
      const from = edges.find(e => e.to.node === at && e.to.port === port)?.from;
      if (!from) return none;
      if (this.missing(from.node) === null) {
        const tree = nodes.find(n => n.id === from.node)?.kind === 'monitor.tree';
        const cause = tree ? this.pinError(from.node, from.port) : null;
        return cause && cause.key !== NO_INPUT ? { ...none, cause } : none;
      }
      at = from.node;
    }
    return none;
  }

  /** The port whose bytes are all of a view's value: a record's are its JSON */
  bytesOf(view: BmUiNode): BmEdge['from'] | null {
    const edge = this.wireOf(view);
    const from = edge && wireSource(this.sheet, edge);
    if (!from) return null;
    return wireType(this.sheet, edge) === 'record' ? this.jsonOf(from) : from;
  }

  private wireOf(view: BmUiNode): BmEdge | undefined {
    return this.sheet.edges.find(e => e.to.node === view.id && e.to.port === MONITOR_IN);
  }

  /** Where a record's JSON is, for one that a view of it made */
  private jsonOf({ node, port }: BmEdge['from']): BmEdge['from'] | null {
    const json = recordJsonId(node, port);
    return json in this.graph.nodes ? { node: json, port: 'out' } : null;
  }

  /** The value wired into a view, why it has none, or the node it needs a page for */
  valueOf(view: BmUiNode): Partial<RunOutput> | Pick<NotRun, 'needs'> {
    const { sheet, graph } = this;
    const edge = this.wireOf(view);
    if (!edge) return { error: { key: NOT_WIRED, node: view.id } };
    // The engine would read an input with no value as an empty one
    const from = this.missing(view.id) === null ? wireSource(sheet, edge) : null;
    if (!from) return { error: this.missingError(view.id) };
    const type = wireType(sheet, edge);
    const start = sheet.nodes.find(node => node.id === from.node);
    try {
      const value = readValue(type, from, {
        json: this.jsonOf(from),
        query: start?.kind === 'op' && start.op === QUERY_OP,
      });
      return { ...value, stoppedAt: limitBefore(nodesBefore(graph, specOf, from)) };
    } catch (error) {
      if (error instanceof ValueError) return { type, error: error.error };
      if (!(error instanceof NeedsPage)) throw error;
      const needs = pageNodeBefore(nodesBefore(graph, specOf, from));
      return needs
        ? { needs }
        : { type, error: { key: NEVER_READY, node: documentNode(from.node) } };
    }
  }
}

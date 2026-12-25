/**
 * Decode image's frames stepped through faster than they are made (Arrow up held down in Frame):
 * each edit would stop the run of the one before, and no picture would come until the last. The
 * next frame waits for the one under way to be drawn instead, and the frames asked for meanwhile are
 * skipped: the graph's sync sends the last one. Inside an opened chain the frame is a part of the
 * definition, so the change comes as another version of it; a chain's own parameter can be a frame too.
 */
import type { BmChain, BmEdit, BmGraph, BmNode } from '@shared/tools/bitsmixer/client/types';
import { DECODE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import { applyEdits, sameJson } from './graph-glue';

/** A frame that takes longer than this is given up for the next one */
const MOST = 1000;
const LOOK_AGAIN = 10;

const reading = new Map<string, number>();

/** A view reads the picture an engine node gives (its path inside an instance), until the returned function is called */
export function pictureReading(node: string): () => void {
  reading.set(node, (reading.get(node) ?? 0) + 1);
  let over = false;
  return () => {
    if (over) return;
    over = true;
    const left = (reading.get(node) ?? 1) - 1;
    if (left) reading.set(node, left);
    else reading.delete(node);
  };
}

/** The views that show a node's picture: each says whether the value it asked for isn't the last one */
const views = new Map<string, Set<() => boolean>>();

/** A view shows the node's picture, until the returned function is called; `behind`: it's still to ask */
export function pictureView(node: string, behind: () => boolean): () => void {
  const shown = views.get(node) ?? new Set();
  views.set(node, shown.add(behind));
  return () => {
    shown.delete(behind);
    if (!shown.size && views.get(node) === shown) views.delete(node);
  };
}

type Nodes = BmChain['nodes'];

function without(node: BmNode, ids: readonly string[]): BmNode {
  if (!('params' in node) || !node.params) return node;
  const params = Object.entries(node.params).filter(([id]) => !ids.includes(id));
  return { ...node, params: Object.fromEntries(params) } as BmNode;
}

/** The parameters whose values differ */
function paramsChanged(a: BmNode, b: BmNode): string[] {
  const [from, to] = [a, b].map(n => ('params' in n ? n.params : undefined) ?? {});
  return Object.keys({ ...from, ...to }).filter(id => !sameJson(from[id], to[id]));
}

const isFrame = (node: Nodes[string], param: string) =>
  node.type === 'op' && node.op === DECODE_IMAGE && param === 'frame';

/** The nodes in an instance whose frame its parameter is, none for a Decode image's own; else null */
function framesOf(node: Nodes[string], param: string, chains: BmGraph['chains']): string[] | null {
  if (isFrame(node, param)) return [];
  if (node.type !== 'chain') return null;
  const chain = chains?.[node.chain];
  const targets = chain?.params.find(p => p.id === param)?.targets.map(splitEnd);
  if (!chain || !targets?.length) return null;
  return targets.every(([id, inner]) => chain.nodes[id] && isFrame(chain.nodes[id], inner))
    ? targets.map(([id]) => id)
    : null;
}

const splitEnd = (end: string): [string, string] => {
  const dot = end.indexOf('.');
  return [end.slice(0, dot), end.slice(dot + 1)];
};

/**
 * The nodes, by their paths, that give another picture when other frames are all that changed: Decode
 * image and the instances it is in; else null
 */
function framesChanged(
  prev: { nodes: Nodes; chains: BmGraph['chains'] },
  next: { nodes: Nodes; chains: BmGraph['chains'] },
  prefix = ''
): string[] | null {
  const ids = Object.keys(next.nodes);
  if (ids.length !== Object.keys(prev.nodes).length) return null;
  const out: string[] = [];
  for (const id of ids) {
    const a = prev.nodes[id];
    const b = next.nodes[id];
    if (!a || sameJson(a, b)) continue;
    if (a.type === 'chainInput' || b.type === 'chainInput') return null;
    const params = paramsChanged(a, b);
    for (const param of params) {
      const paths = framesOf(b, param, next.chains);
      if (!paths) return null;
      out.push(...paths.map(path => `${prefix}${id}/${path}`));
    }
    out.push(prefix + id);
    const [was, is] = [without(a, params), without(b, params)];
    if (was.type === 'chain' && is.type === 'chain' && was.chain !== is.chain) {
      const [from, to] = [prev.chains?.[was.chain], next.chains?.[is.chain]];
      if (!from || !to || !sameJson({ ...was, chain: is.chain }, is)) return null;
      if (!sameJson({ ...from, nodes: {} }, { ...to, nodes: {} })) return null;
      const inner = framesChanged(
        { nodes: from.nodes, chains: prev.chains },
        { nodes: to.nodes, chains: next.chains },
        `${prefix}${id}/`
      );
      if (!inner) return null;
      out.push(...inner);
    } else if (!sameJson(was, is)) return null;
  }
  return out;
}

/** Whether a change's edits can be only that: a look at all the nodes only for these */
const canBeFrame = (edits: readonly BmEdit[], graph: BmGraph) =>
  edits.some(
    e =>
      'setNodeChain' in e ||
      ('setParam' in e && !!framesOf(graph.nodes[e.setParam.node], e.setParam.param, graph.chains))
  );

export class FramePace {
  /** `told`: the views heard that the engine has it */
  private last: { nodes: string; at: number; told: boolean } | null = null;

  /** `busy`: the engine still works on the value of the node at this path */
  constructor(private readonly busy: (node: string) => boolean) {}

  /** The views were told of the graph the engine has */
  told(): void {
    if (this.last) this.last.told = true;
  }

  /** Null: the edits go to the engine now. Else ask again once this resolves */
  hold(edits: readonly BmEdit[], graph: BmGraph): Promise<void> | null {
    if (!canBeFrame(edits, graph)) return null;
    const next = applyEdits(graph, edits);
    const paths = framesChanged(
      { nodes: graph.nodes, chains: graph.chains },
      { nodes: next.nodes, chains: next.chains }
    );
    if (!paths?.length) return null;
    const nodes = paths.join(' ');
    const now = performance.now();
    const last = this.last?.nodes === nodes ? this.last : null;
    const since = last ? now - last.at : Infinity;
    // On a large sheet a view is drawn with the new value long after it was told of it, and asks then
    const underWay = (path: string) =>
      reading.has(path) || this.busy(path) || [...(views.get(path) ?? [])].some(behind => behind());
    if (since < MOST && (last?.told === false || paths.some(underWay)))
      return new Promise(resolve => setTimeout(resolve, LOOK_AGAIN));
    this.last = { nodes, at: now, told: false };
    return null;
  }
}

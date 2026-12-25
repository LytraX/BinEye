/**
 * Decode image's frames stepped through faster than they are made (Arrow up held down in Frame):
 * each edit would stop the run of the one before, and no picture would come until the last. The
 * next frame waits for the one under way to be drawn instead, and the frames asked for meanwhile are
 * skipped: the graph's sync sends the last one. Inside an opened chain the frame is a part of the
 * definition, so the change comes as another version of it.
 */
import type { BmChain, BmEdit, BmGraph, BmNode } from '@shared/tools/bitsmixer/client/types';
import { DECODE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import { applyEdits, sameJson } from './graph-glue';

/** A frame that takes longer than this is given up for the next one */
const MOST = 1000;
/** The views ask for a new value's picture after they are told of it and drawn again, in ms */
const VIEWS_ASK = 40;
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

type Nodes = BmChain['nodes'];

function withoutFrame(node: BmNode): BmNode {
  if (!('params' in node) || !node.params) return node;
  const params = Object.entries(node.params).filter(([id]) => id !== 'frame');
  return { ...node, params: Object.fromEntries(params) } as BmNode;
}

/** The Decode image nodes, by their paths, of which another frame is all that changed; else null */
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
    if (a.type === 'op' && b.type === 'op' && b.op === DECODE_IMAGE) {
      if (!sameJson(withoutFrame(a), withoutFrame(b))) return null;
      out.push(prefix + id);
    } else if (a.type === 'chain' && b.type === 'chain') {
      const [from, to] = [prev.chains?.[a.chain], next.chains?.[b.chain]];
      if (!from || !to || !sameJson({ ...a, chain: b.chain }, b)) return null;
      if (!sameJson({ ...from, nodes: {} }, { ...to, nodes: {} })) return null;
      const inner = framesChanged(
        { nodes: from.nodes, chains: prev.chains },
        { nodes: to.nodes, chains: next.chains },
        `${prefix}${id}/`
      );
      if (!inner) return null;
      out.push(...inner);
    } else return null;
  }
  return out;
}

/** Whether a change's edits can be only that: a look at all the nodes only for these */
const canBeFrame = (edits: readonly BmEdit[]) =>
  edits.length === 1
    ? 'setParam' in edits[0] && edits[0].setParam.param === 'frame'
    : edits.some(e => 'setNodeChain' in e);

export class FramePace {
  /** `told`: when the views heard that the engine has it */
  private last: { nodes: string; at: number; told?: number } | null = null;

  /** `busy`: the engine still works on the value of the node at this path */
  constructor(private readonly busy: (node: string) => boolean) {}

  /** The views were told of the graph the engine has */
  told(): void {
    if (this.last) this.last.told ??= performance.now();
  }

  /** Null: the edits go to the engine now. Else ask again once this resolves */
  hold(edits: readonly BmEdit[], graph: BmGraph): Promise<void> | null {
    if (!canBeFrame(edits)) return null;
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
    const asking = last && now - (last.told ?? now) < VIEWS_ASK;
    const underWay = () => paths.some(path => reading.has(path) || this.busy(path));
    if (since < MOST && (asking || underWay()))
      return new Promise(resolve => setTimeout(resolve, LOOK_AGAIN));
    this.last = { nodes, at: now };
    return null;
  }
}

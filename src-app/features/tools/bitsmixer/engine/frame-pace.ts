/**
 * Decode image's frames stepped through faster than they are made (Arrow up held down in Frame):
 * each edit would stop the run of the one before, and no picture would come until the last. The
 * next frame waits for the one under way to be drawn instead, and the frames asked for meanwhile are
 * skipped: the graph's sync sends the last one.
 */
import type { BmEdit, BmGraph } from '@shared/tools/bitsmixer/client/types';
import { DECODE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';

/** A frame that takes longer than this is given up for the next one */
const MOST = 1000;
/** The views ask for a new value's picture after they are drawn again with it, in ms */
const VIEWS_ASK = 40;
const LOOK_AGAIN = 10;

const reading = new Map<string, number>();

/** A view reads the picture an engine node gives, until the returned function is called */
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

export class FramePace {
  private last: { node: string; at: number } | null = null;

  /** `busy`: the engine still works on the node's value */
  constructor(private readonly busy: (node: string) => boolean) {}

  /** Null: the edit goes to the engine now. Else ask again once this resolves */
  hold(edits: readonly BmEdit[], graph: BmGraph): Promise<void> | null {
    const [edit] = edits;
    if (edits.length !== 1 || !('setParam' in edit)) return null;
    const { node, param } = edit.setParam;
    const op = graph.nodes[node];
    if (param !== 'frame' || op?.type !== 'op' || op.op !== DECODE_IMAGE) return null;
    const now = performance.now();
    const since = this.last?.node === node ? now - this.last.at : Infinity;
    if (since < VIEWS_ASK || (since < MOST && (reading.has(node) || this.busy(node))))
      return new Promise(resolve => setTimeout(resolve, LOOK_AGAIN));
    this.last = { node, at: now };
    return null;
  }
}

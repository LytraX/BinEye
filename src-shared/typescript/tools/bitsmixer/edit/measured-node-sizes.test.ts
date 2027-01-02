/**
 * The size a node is given before it is drawn, against the canvas's own (measured-node-sizes.json,
 * written by scripts/e2e/measure-node-sizes.mjs in Chrome): every op with its defaults, and the
 * other kinds with what they may hold
 */
import '@shared/headless/texts';
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import type { BmUiNode } from '@shared/tools/bitsmixer/projection/sheet';
import { registerOpTexts } from '@shared/tools/bitsmixer/ops';
import measured from './measured-node-sizes.json';
import { newNodeOf, type NewNode } from './new-node';
import { estimatedSize } from './node-sizes';
import { portHeight } from './port-places';
import { portsOf } from './wires';

interface Measured {
  node: NewNode;
  /** What an Input, a List input or a File holds */
  source?: object;
  /** The node's own fields, over a new one's */
  set?: object;
  /** A Request with another one in front of it */
  isAfter?: boolean;
  width: number;
  height: number;
  ports: Record<string, number>;
}

/** How much larger a node may be drawn than its estimate, and how much smaller */
const LARGER = 8;
const SMALLER = 60;

registerOpTexts();

const cases = Object.entries(measured as unknown as Record<string, Measured>);

const made = ({ node, source, set }: Measured): BmUiNode => {
  const created = newNodeOf(node, {
    id: 'n1',
    at: { x: 0, y: 0 },
    nodes: [],
    source: source ? 'src-1' : null,
  });
  if (!created) throw new Error(`no ${node.kind}`);
  return { ...created, ...(source ? { source: 'src-1' } : {}), ...set } as BmUiNode;
};
const sourceOf = (source?: object) => () => source as SourceDoc | undefined;

describe('a node before it is drawn', () => {
  it.each(cases)('%s has the size it is drawn with', (_, m) => {
    const estimate = estimatedSize(made(m), { sourceOf: sourceOf(m.source), isAfter: m.isAfter });
    for (const side of ['width', 'height'] as const) {
      expect(m[side] - estimate[side]).toBeLessThanOrEqual(LARGER);
      expect(estimate[side] - m[side]).toBeLessThanOrEqual(SMALLER);
    }
  });

  it.each(cases)('%s has its ports where they are drawn', (_, m) => {
    const node = made(m);
    const portY = portHeight(node, m.height);
    for (const port of portsOf(node)) {
      if (!(port.id in m.ports)) continue;
      expect(Math.abs(portY(port.id, port.direction) - m.ports[port.id])).toBeLessThanOrEqual(8);
    }
  });
});

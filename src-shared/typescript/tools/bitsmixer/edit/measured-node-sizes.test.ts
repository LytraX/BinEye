/**
 * The sizes the edits give a node before the canvas measures it, against the canvas's own
 * (measured-node-sizes.json, written by scripts/e2e/measure-node-sizes.mjs in Chrome)
 */
import { ARRANGE_GAP, nodeSize, portHeight } from './arrange';
import measured from './measured-node-sizes.json';
import { newNodeOf, type NewNode } from './new-node';
import { portsOf } from './wires';

const kinds = Object.entries(
  measured as Record<
    string,
    { node: NewNode; width: number; height: number; ports: Record<string, number> }
  >
);

const created = (node: NewNode) => {
  const made = newNodeOf(node, { id: 'n1', at: { x: 0, y: 0 }, nodes: [] });
  if (!made) throw new Error(`no ${node.kind}`);
  return made;
};

describe('a node arranged before it is measured', () => {
  it.each(kinds)(
    '%s is never so much larger than its estimate that it reaches the next',
    (_, m) => {
      const estimate = nodeSize(created(m.node));
      expect(m.width - estimate.width).toBeLessThan(ARRANGE_GAP.x);
      expect(m.height - estimate.height).toBeLessThan(ARRANGE_GAP.y);
    }
  );

  it.each(kinds)('%s has its ports where the canvas draws them', (_, m) => {
    const node = created(m.node);
    const portY = portHeight(node, m.height);
    for (const port of portsOf(node)) {
      if (!(port.id in m.ports)) continue;
      expect(Math.abs(portY(port.id, port.direction) - m.ports[port.id])).toBeLessThanOrEqual(4);
    }
  });
});

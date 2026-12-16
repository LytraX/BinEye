/** The places of a drawn graph's nodes */
import { layoutGraph, type NodeSize } from './drawing-layout';

const GAP = { x: 50, y: 20 };
const size = (height = 100, width = 200): NodeSize => ({
  width,
  height,
  portY: (port, side) => (side === 'out' ? height - 10 : port === 'b' ? 60 : 30),
});
const wire = (from: string, to: string) => {
  const [node, port = 'in'] = to.split('.');
  return { from: { node: from, port: 'out' }, to: { node, port } };
};

function place(
  ids: string[],
  wires: ReturnType<typeof wire>[],
  sizes: Record<string, NodeSize> = {}
) {
  const { places, ...whole } = layoutGraph(ids, wires, id => sizes[id] ?? size(), GAP);
  const at = (id: string) => places.get(id) as { x: number; y: number };
  return { at, whole };
}

it('a chain goes from left to right, its wires straight', () => {
  const { at } = place(['a', 'b', 'c'], [wire('a', 'b'), wire('b', 'c')]);
  expect([at('a').x, at('b').x, at('c').x]).toEqual([0, 250, 500]);
  // An output is 90 under its node's top and an input 30
  expect([at('a').y, at('b').y, at('c').y]).toEqual([0, 60, 120]);
});

it('an input stands right before the first node it feeds', () => {
  const { at } = place(
    ['a', 'b', 'c', 'key'],
    [wire('a', 'b'), wire('b', 'c'), wire('key', 'c.b')]
  );
  expect(at('key').x).toBe(at('b').x);
});

it('nodes of a column are in the order of the ports they feed, and never over each other', () => {
  const { at } = place(['second', 'first', 'op'], [wire('second', 'op.b'), wire('first', 'op.a')]);
  expect(at('second').y - at('first').y).toBeGreaterThanOrEqual(100 + GAP.y);
});

it('a graph of several results fits its size, whatever the nodes are', () => {
  const ids = ['op', 'r1', 'r2', 'r3'];
  const sizes = { r1: size(40, 300), r2: size(220, 150), r3: size(70) };
  const { at, whole } = place(
    ids,
    ['r1', 'r2', 'r3'].map(id => wire('op', id)),
    sizes
  );
  const boxes = ids.map(id => ({
    ...at(id),
    ...((sizes as Record<string, NodeSize>)[id] ?? size()),
  }));
  expect(Math.min(...boxes.map(box => box.y))).toBe(0);
  expect(Math.max(...boxes.map(box => box.y + box.height))).toBe(whole.height);
  expect(Math.max(...boxes.map(box => box.x + box.width))).toBe(whole.width);
  // What's fed stands at its column's left edge, so the wires into it are of one length
  expect(new Set(['r1', 'r2', 'r3'].map(id => at(id).x)).size).toBe(1);
});

it('a wire that passes a column has a lane there, clear of its nodes', () => {
  const wires = [wire('a', 'b'), wire('b', 'c.b'), wire('a', 'c')];
  const ids = ['a', 'b', 'c'];
  const { places, lanes, height } = layoutGraph(ids, wires, () => size(), GAP);
  expect([...places.keys()].sort()).toEqual(ids);
  expect([...lanes.keys()]).toEqual([2]);
  const [lane] = lanes.get(2) ?? [];
  const b = places.get('b') ?? { x: 0, y: 0 };
  expect(lane).toMatchObject({ left: b.x, right: b.x + 200 });
  expect(lane.y <= b.y - GAP.y || lane.y >= b.y + 100 + GAP.y).toBe(true);
  expect(lane.y).toBeGreaterThanOrEqual(0);
  expect(lane.y).toBeLessThanOrEqual(height);
});

it('a wire from beside a wider node is straight to the edge of their column', () => {
  const wires = [wire('a', 'b'), wire('b', 'c'), wire('key', 'c.b')];
  const sizes: Record<string, NodeSize> = { key: size(100, 300) };
  const ids = ['a', 'b', 'key', 'c'];
  const { places, lanes } = layoutGraph(ids, wires, id => sizes[id] ?? size(), GAP);
  const b = places.get('b') ?? { x: 0, y: 0 };
  expect([...lanes]).toEqual([
    [1, [{ left: b.x + 200, right: b.x + 300, y: b.y + 90, own: true }]],
  ]);
});

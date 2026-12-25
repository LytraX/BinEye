/**
 * @jest-environment node
 *
 * A sheet arranged with its frames: on sheets made at random, each frame keeps its own nodes, and
 * a sheet arranged again stays as it is
 */
import type { SheetFrame } from '../format/common/frames';
import { arrangedAmong, arrangedPlaces, placeNear, rectOf } from './arrange';
import type { Edge } from './edges';
import { arrangedOver, frameAround, nodesInFrame, refittedFrames, type NodeRects } from './frames';
import { rectsOverlap } from './placement';
import type { NodeDrawing } from './wire-paths';

interface Node {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  view?: boolean;
}
interface Sheet {
  nodes: Node[];
  edges: Edge[];
  frames: readonly SheetFrame[];
}

const drawing: NodeDrawing<Node> = {
  size: ({ width, height }) => ({ width, height }),
  ports: () => [
    { id: 'in', direction: 'in' },
    { id: 'out', direction: 'out' },
  ],
  portHeight: () => () => 50,
  title: ({ id }) => id,
  isView: ({ view }) => !!view,
  hasTwins: () => true,
  angles: () => null,
};

const rectsOf = (nodes: readonly Node[]): NodeRects =>
  new Map(nodes.map(n => [n.id, rectOf(n, drawing)]));
const node = (id: string, x: number, y: number): Node => ({ id, x, y, width: 200, height: 100 });
const wire = (from: string, to: string): Edge => ({
  from: { node: from, port: 'out' },
  to: { node: to, port: 'in' },
});
const framed = (sheet: Sheet, nodes: readonly string[]): Sheet => {
  const rects = rectsOf(sheet.nodes);
  const room = frameAround(nodes, rects, sheet.frames);
  if (!room) throw new Error('No node');
  const at = new Map(room.others.map(other => [other.id, other]));
  const frames = sheet.frames.map(f => ({ ...f, ...at.get(f.id) }));
  const id = `f${frames.length + 1}`;
  return { ...sheet, frames: [...frames, { id, colour: 'c1', ...room.place }] };
};

function arranged(sheet: Sheet, nodes?: readonly string[]) {
  const places = nodes ? arrangedAmong(sheet, nodes, drawing) : arrangedPlaces(sheet, drawing);
  const next = sheet.nodes.map(n => ({ ...n, ...places.get(n.id) }));
  const [before, after] = [rectsOf(sheet.nodes), rectsOf(next)];
  const stays = [...places].every(([id, { x, y }]) => {
    const was = before.get(id);
    return was?.x === x && was.y === y;
  });
  const frames = stays ? sheet.frames : refittedFrames(sheet.frames, before, after, places);
  const over = arrangedOver(sheet.frames, frames, before, after, new Set(places.keys()));
  return { sheet: { ...sheet, nodes: next, frames }, over };
}

const ownsOf = ({ nodes, frames }: Sheet) =>
  new Map(frames.map(f => [f.id, new Set(nodesInFrame(f, rectsOf(nodes)))]));

function random(seed: number) {
  let state = seed * 2654435761 + 1;
  return (below: number) => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return ((state ^ (state >>> 13)) >>> 0) % below;
  };
}

function randomSheet(seed: number): Sheet {
  const pick = random(seed);
  const count = 3 + pick(10);
  const nodes = Array.from({ length: count }, (_, k) => ({
    id: `n${k}`,
    x: pick(8) * 300,
    y: pick(8) * 220,
    width: 60 + pick(300),
    height: 40 + pick(170),
    view: pick(4) === 0,
  }));
  const edges = Array.from({ length: pick(count * 2) }, () => {
    const to = 1 + pick(count - 1);
    return wire(`n${pick(to)}`, `n${to}`);
  });
  let sheet: Sheet = { nodes, edges, frames: [] };
  for (let k = pick(4); k >= 0; k--) {
    const first = pick(count);
    sheet = framed(
      sheet,
      nodes.slice(first, first + 1 + pick(4)).map(({ id }) => id)
    );
  }
  // Every other sheet's frames with room to spare, as one drawn by hand has
  if (seed % 2) return sheet;
  const roomy = sheet.frames.map(f => ({
    ...f,
    width: f.width + pick(4) * 200,
    height: f.height + pick(4) * 150,
  }));
  return { ...sheet, frames: roomy };
}

it('keeps each frame’s own nodes in it and the others out, unless two frames cross', () => {
  let [crossing, whole] = [0, 0];
  for (let seed = 0; seed < 1500; seed++) {
    const sheet = randomSheet(seed);
    const owns = ownsOf(sheet);
    const shares = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
      const common = [...a].filter(id => b.has(id)).length;
      return common > 0 && common < Math.min(a.size, b.size);
    };
    const free = [...owns].filter(([, own]) => ![...owns.values()].some(b => shares(own, b)));
    const { sheet: next, over } = arranged(sheet);
    const said = over.filter(({ frame }) => free.some(([id]) => id === frame));
    expect({ seed, said }).toEqual({ seed, said: [] });
    const now = ownsOf(next);
    for (const [id, own] of free) expect({ seed, own: now.get(id) }).toEqual({ seed, own });
    const rects = [...rectsOf(next.nodes).values()];
    const lie = rects.some((a, k) => rects.slice(k + 1).some(b => rectsOverlap(a, b)));
    expect({ seed, lie }).toEqual({ seed, lie: false });
    if (free.length < owns.size) crossing++;
    else {
      whole++;
      expect({ seed, ...arranged(next).sheet }).toEqual({ seed, ...next });
    }
  }
  expect(Math.min(crossing, whole)).toBeGreaterThan(100);
});

it('stands two frames whose nodes read the same input beside each other', () => {
  const nodes = [
    node('in', 0, 0),
    ...[node('a1', 400, 0), node('a2', 700, 0)],
    ...[node('b1', 400, 400), node('b2', 700, 400)],
  ];
  const edges = [
    ...['a1', 'b1', 'a2', 'b2'].map(id => wire('in', id)),
    ...[wire('a1', 'a2'), wire('b1', 'b2')],
  ];
  const sheet = framed(framed({ nodes, edges, frames: [] }, ['a1', 'a2']), ['b1', 'b2']);
  const { sheet: next, over } = arranged(sheet);
  expect(over).toEqual([]);
  const [a, b] = next.frames;
  expect(rectsOverlap(a, b)).toBe(false);
});

it('names a frame that lies over nodes it didn’t have, where two frames cross', () => {
  const nodes = [node('a', 0, 0), node('b', 0, 200), node('c', 0, 400), node('d', 0, 600)];
  // The shared nodes go to both ends of the row of three
  const edges = [wire('b', 'c'), wire('c', 'a'), wire('a', 'd')];
  const sheet = framed(framed({ nodes, edges, frames: [] }, ['a', 'b']), ['b', 'c', 'd']);
  const { over } = arranged(sheet);
  expect(over).toEqual([{ frame: 'f2', nodes: ['a'] }]);
});

it('lays some nodes out beside the frames of the others', () => {
  const nodes = [node('a', 0, 0), node('b', 300, 0), node('c', 0, 300), node('d', 0, 130)];
  const sheet = framed({ nodes, edges: [wire('c', 'd')], frames: [] }, ['a', 'b']);
  const { sheet: next, over } = arranged(sheet, ['c', 'd']);
  expect(over).toEqual([]);
  expect(next.frames).toEqual(sheet.frames);
});

it('takes no other node into a frame with room to spare whose own nodes keep their place', () => {
  const nodes = [node('a', 0, 0), node('b', 900, 500), node('c', 2500, 2500)];
  const roomy: SheetFrame = { id: 'f1', colour: 'c1', x: -40, y: -60, width: 1100, height: 500 };
  const edges = [wire('a', 'b'), wire('b', 'c')];
  const all = arranged({ nodes, edges, frames: [roomy] });
  expect(all.sheet.nodes[0]).toEqual(nodes[0]);
  expect(all.over).toEqual([]);
  expect([...(ownsOf(all.sheet).get('f1') ?? [])]).toEqual(['a']);
  // Only one of its two nodes is arranged, and stays
  const two = { nodes: [...nodes, node('d', 0, 300)], edges, frames: [roomy] };
  const some = arranged(two, ['a', 'b', 'c']);
  expect(some.sheet.nodes[0]).toEqual(nodes[0]);
  expect(some.over).toEqual([]);
  expect([...(ownsOf(some.sheet).get('f1') ?? [])]).toEqual(['a', 'd']);
});

it('leaves the frames of the others as they are, and names each that lies over a node it laid out', () => {
  for (let seed = 0; seed < 1500; seed++) {
    const sheet = randomSheet(seed);
    const pick = random(seed + 7);
    const ids = sheet.nodes.flatMap(({ id }) => (pick(2) ? id : []));
    const { sheet: next, over } = arranged(sheet, ids);
    const now = ownsOf(next);
    for (const [k, [id, own]] of [...ownsOf(sheet)].entries()) {
      if (!ids.some(one => own.has(one))) expect(next.frames[k]).toEqual(sheet.frames[k]);
      const named = new Set([...own, ...(over.find(({ frame }) => frame === id)?.nodes ?? [])]);
      const came = [...(now.get(id) ?? [])].filter(one => !named.has(one));
      expect({ seed, id, came }).toEqual({ seed, id, came: [] });
    }
  }
});

it('puts a node without a place into no frame', () => {
  const nodes = [node('a', 0, 0), node('b', 900, 0)];
  const { frames } = framed({ nodes, edges: [], frames: [] }, ['a', 'b']);
  const one = node('new', 0, 0);
  const at = (apart: readonly SheetFrame[]) =>
    rectOf(
      { ...one, ...placeNear(one, nodes, [wire('a', 'new')], drawing, () => null, apart) },
      drawing
    );
  expect(rectsOverlap(frames[0], at([]))).toBe(true);
  expect(rectsOverlap(frames[0], at(frames))).toBe(false);
});

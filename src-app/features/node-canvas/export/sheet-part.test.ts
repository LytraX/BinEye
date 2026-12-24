/** Some of a sheet's nodes as a scene: the wires between them, with what sits on those, and their frames */
import { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { el, stubLayout } from './layout-test-utils';
import { measureScene } from './measure-scene';

jest.mock('./dev', () => ({ DEV: false }));

beforeAll(() => {
  Object.assign(globalThis, {
    ResizeObserver: class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  });
  stubLayout();
});

/** a → b → c, each wire with a chip */
function chain(): NodeCanvasEngine {
  const engine = new NodeCanvasEngine();
  const edges = el('div', { attributes: { 'data-node-canvas-edges': '' } });
  const world = el('div', { attributes: { 'data-node-canvas-world': '' } }, edges);
  const container = el('div', {}, world);
  document.body.replaceChildren(container);
  jest.spyOn(engine, 'getContainer').mockReturnValue(container);
  jest.spyOn(engine, 'getNodeRect').mockReturnValue({ x: 0, y: 0, width: 100, height: 50 });
  for (const id of ['a', 'b', 'c'])
    world.append(el('div', { attributes: { 'data-node-canvas-node': id } }, id));
  for (const [from, to] of ['ab', 'bc']) {
    const drawn = { stroke: 'rgb(1, 2, 3)' };
    const path = el('path' as 'div', { css: drawn }) as Element as SVGPathElement;
    edges.append(path);
    engine.attachEdge(
      `${from}${to}`,
      { nodeId: from, portId: 'o' },
      { nodeId: to, portId: 'i' },
      path
    );
    path.setAttribute('d', `M 0 0 ${from}${to}`);
    const label = { 'data-node-canvas-edge-label': `${from}${to}` };
    world.append(el('div', { attributes: label }, el('span', { at: [5, 5, 20, 10] }, 'chip')));
  }
  return engine;
}

it('takes the wires between the nodes, and no others', () => {
  const lines = (nodes: string[], part?: boolean) => {
    const scene = measureScene(chain(), nodes, part);
    return [scene.nodes.length, scene.lines.map(({ d }) => d.slice(-2)), scene.labels?.length ?? 0];
  };
  expect(lines(['a', 'b', 'c'])).toEqual([3, ['ab', 'bc'], 2]);
  expect(lines(['b', 'c'], true)).toEqual([2, ['bc'], 1]);
  expect(lines(['a', 'c'], true)).toEqual([2, [], 0]);
});

/** The chain's nodes 200 apart, with a frame around `a` and `b`, one around `c`, and one around none */
function framed(): NodeCanvasEngine {
  const engine = chain();
  const at: Record<string, number> = { a: 0, b: 200, c: 400 };
  jest
    .spyOn(engine, 'getNodeRect')
    .mockImplementation(id => ({ x: at[id], y: 0, width: 100, height: 50 }));
  jest
    .spyOn(engine, 'getNodeRects')
    .mockReturnValue(
      new Map(Object.entries(at).map(([id, x]) => [id, { x, y: 0, width: 100, height: 50 }]))
    );
  const world = engine.getContainer()?.firstElementChild;
  for (const [id, x, width] of [
    ['ab', -20, 340],
    ['c', 380, 140],
    ['none', 900, 200],
  ] as const) {
    const title = el('span', { at: [5, 5, 60, 20] }, `Title ${id}`);
    const root = el('div', { attributes: { 'data-node-canvas-frame': id } }, title);
    world?.prepend(root);
    engine.attachFrame(id, root);
    engine.setFramePlaces([{ id, x, y: -40, width, height: 110 }]);
  }
  return engine;
}

it('takes the frames, and of some nodes those whose nodes are all among them', () => {
  const frames = (nodes: string[], part?: boolean) =>
    measureScene(framed(), nodes, part).frames?.map(({ id }) => id);
  expect(frames(['a', 'b', 'c'])).toEqual(['none', 'c', 'ab']);
  expect(frames(['a', 'b'], true)).toEqual(['ab']);
  expect(frames(['b', 'c'], true)).toEqual(['c']);
  expect(frames(['a'], true)).toBeUndefined();
});

it('has room for the frames, with their titles, as they are at 100 %', () => {
  const engine = framed();
  const zooms: string[] = [];
  const roots = [
    ...(engine.getContainer()?.querySelectorAll<HTMLElement>('[data-node-canvas-frame]') ?? []),
  ];
  const { getClientRects: read } = Range.prototype as {
    getClientRects: (this: Range) => DOMRectList;
  };
  jest.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
    const frame = this.startContainer.parentElement?.closest<HTMLElement>(
      '[data-node-canvas-frame]'
    );
    if (frame) zooms.push(frame.style.getPropertyValue('--node-canvas-zoom'));
    return read.call(this);
  });
  const scene = measureScene(engine, ['a', 'b', 'c']);
  expect(scene.bounds).toEqual({ x: -80, y: -100, width: 1240, height: 230 });
  expect(
    scene.frames?.map(({ primitives }) => primitives.map(p => p.type === 'text' && p.text))
  ).toEqual([['Title none'], ['Title c'], ['Title ab']]);
  expect(new Set(zooms)).toEqual(new Set(['1']));
  expect(roots.map(root => root.style.getPropertyValue('--node-canvas-zoom'))).toEqual([
    '',
    '',
    '',
  ]);
});

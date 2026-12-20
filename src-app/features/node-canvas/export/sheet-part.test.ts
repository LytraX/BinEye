/** Some of a sheet's nodes as a scene: the wires between them, with what sits on those, alone */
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

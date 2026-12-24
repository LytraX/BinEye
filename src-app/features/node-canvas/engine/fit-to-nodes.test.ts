import { NodeCanvasEngine } from './node-canvas-engine';

beforeAll(() => {
  Object.assign(globalThis, {
    ResizeObserver: class {
      observe = () => undefined;
      unobserve = () => undefined;
      disconnect = () => undefined;
    },
  });
});

/** A canvas of 800×600 with nodes of 100×100 at these places */
function canvas(places: Record<string, [number, number]>) {
  const engine = new NodeCanvasEngine();
  const container = document.createElement('div');
  container.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600);
  engine.attachContainer(container);
  for (const [id, [x, y]] of Object.entries(places)) {
    const root = document.createElement('div');
    const size = { value: 100, configurable: true };
    Object.defineProperties(root, { offsetWidth: size, offsetHeight: size });
    root.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    document.body.append(root);
    engine.setNodePosition(id, x, y);
    engine.attachNode(id, root);
    engine.attachNodeBody(id, root, []);
    engine.measureNode(id);
  }
  return engine;
}

if (!('DOMRect' in globalThis))
  Object.assign(globalThis, {
    DOMRect: class {
      constructor(
        readonly left: number,
        readonly top: number,
        readonly width: number,
        readonly height: number
      ) {}
      get right() {
        return this.left + this.width;
      }
      get bottom() {
        return this.top + this.height;
      }
    },
  });

it('moves the view to nodes out of it, all of them and no others', () => {
  const engine = canvas({ a: [5000, 0], b: [5300, 0], far: [-9000, 0] });
  engine.fitToNodes(['a', 'b'], 40);
  expect(engine.getViewport()).toEqual({ x: 400 - 5200, y: 300 - 50, zoom: 1 });
});

it('zooms out for nodes that are far apart, and in from where nothing can be read', () => {
  const engine = canvas({ a: [0, 0], b: [1900, 0] });
  engine.fitToNodes(['a', 'b'], 40);
  expect(engine.getViewport().zoom).toBeCloseTo(800 / 2080);
  engine.fitToNodes(['a'], 40);
  expect(engine.getViewport().zoom).toBe(1);
});

it('leaves a view that shows them', () => {
  const engine = canvas({ a: [10, 10], half: [750, 10] });
  engine.fitToNodes(['a'], 40);
  expect(engine.getViewport()).toEqual({ x: 0, y: 0, zoom: 1 });
  engine.fitToNodes(['half'], 40);
  expect(engine.getViewport().x).not.toBe(0);
  const now = engine.getViewport();
  engine.fitToNodes(['gone'], 40);
  expect(engine.getViewport()).toEqual(now);
});

it('pans to show an element, only as far as it takes', () => {
  const engine = canvas({});
  const at = (left: number, top: number) => {
    engine.setViewport({ x: 0, y: 0, zoom: 1 });
    const element = document.createElement('div');
    element.getBoundingClientRect = () => new DOMRect(left, top, 100, 28);
    engine.revealElement(element);
    const { x, y } = engine.getViewport();
    return [x, y];
  };
  expect(at(0, 0)).toEqual([0, 0]);
  expect(at(700, 572)).toEqual([0, 0]);
  expect(at(10, -5)).toEqual([0, 21]);
  expect(at(-50, 10)).toEqual([66, 0]);
  expect(at(900, 700)).toEqual([-216, -144]);
});

it('has the frames in the whole of the content, and none among some nodes', () => {
  const engine = canvas({ a: [0, 0] });
  const root = document.createElement('div');
  const detach = engine.attachFrame('f1', root);
  engine.setFramePlaces([{ id: 'f1', x: -500, y: -40, width: 700, height: 900 }]);
  expect(root.style.transform).toBe('translate(-500px, -40px)');
  expect(engine.getContentBounds()).toEqual({ minX: -500, minY: -40, maxX: 200, maxY: 860 });
  expect(engine.getContentBounds(['a'])).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 100 });
  detach();
  expect(engine.getContentBounds()).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 100 });
});

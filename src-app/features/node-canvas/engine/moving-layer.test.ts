import { NodeCanvasEngine } from './node-canvas-engine';

let mockLinux = true;
jest.mock('@utils/system', () => ({
  ...jest.requireActual<object>('@utils/system'),
  get isLinux() {
    return mockLinux;
  },
}));

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function world() {
  const engine = new NodeCanvasEngine();
  const el = document.createElement('div');
  engine.attachWorld(el);
  return { engine, layer: () => el.style.getPropertyValue('will-change') };
}

it('is a layer in the Linux app only while the sheet moves', () => {
  mockLinux = true;
  const { engine, layer } = world();
  expect(layer()).toBe('');
  engine.setViewport({ x: 5, y: 0, zoom: 1 });
  expect(layer()).toBe('transform');
  jest.advanceTimersByTime(150);
  engine.setViewport({ x: 9, y: 0, zoom: 2 });
  jest.advanceTimersByTime(150);
  expect(layer()).toBe('transform');
  jest.advanceTimersByTime(100);
  expect(layer()).toBe('');
});

it('is never one elsewhere', () => {
  mockLinux = false;
  const { engine, layer } = world();
  engine.setViewport({ x: 5, y: 0, zoom: 1 });
  expect(layer()).toBe('');
});

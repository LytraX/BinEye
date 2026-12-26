/** What the minimap draws again for, and what a drag and a click on it do */
import { act, fireEvent, render } from '@testing-library/react';
import type { SheetFrame } from '@shared/format/common/frames';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { CanvasFrames } from '../frames/canvas-frames';
import { NodeCanvasMinimap } from './node-canvas-minimap';

it('draws again when the frames changed, not whenever their tool’s store did', () => {
  const waiting: FrameRequestCallback[] = [];
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => waiting.push(cb));
  const draws = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  window.ResizeObserver ??= class {
    observe = () => undefined;
    unobserve = () => undefined;
    disconnect = () => undefined;
  };
  const frame = { id: 'f1', colour: 'c1', x: 0, y: 0, width: 200, height: 100 };
  let list: readonly SheetFrame[] = [frame];
  let tell: () => void = () => undefined;
  const frames = {
    list: () => list,
    subscribe(listener: () => void) {
      tell = listener;
      return () => undefined;
    },
  } as Partial<CanvasFrames> as CanvasFrames;
  const nodes = {
    getNodes: () => [],
    subscribeNodes: () => () => undefined,
    nodeSize: () => ({ width: 0, height: 0 }),
    nodeColor: () => '#000000',
    frames,
  };
  render(
    <NodeCanvasEngineProvider>
      <NodeCanvasMinimap containerRef={{ current: null }} nodes={nodes} />
    </NodeCanvasEngineProvider>
  );
  const drawnFor = (change: () => void) => {
    act(change);
    waiting.splice(0).forEach(cb => cb(0));
    return draws.mock.calls.length;
  };
  const before = drawnFor(() => undefined);
  expect(drawnFor(() => [1, 2, 3].forEach(tell))).toBe(before);
  list = [{ ...frame, colour: 'c2' }];
  expect(drawnFor(tell)).toBe(before + 1);
  jest.restoreAllMocks();
});

it('a drag of the visible area moves the sheet, and the next click on the minimap counts', () => {
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => (cb(0), 0));
  const context = new Proxy({}, { get: () => () => undefined, set: () => true });
  const spy = jest.spyOn(HTMLCanvasElement.prototype, 'getContext') as jest.SpyInstance;
  spy.mockReturnValue(context);
  const engine = new NodeCanvasEngine();
  const sheet = document.createElement('div');
  const nodes = {
    getNodes: () => [{ id: 'a', x: 0, y: 0 }],
    subscribeNodes: () => () => undefined,
    nodeSize: () => ({ width: 100, height: 100 }),
    nodeColor: () => '#000000',
  };
  const { container } = render(
    <NodeCanvasEngineProvider engine={engine}>
      <NodeCanvasMinimap containerRef={{ current: sheet }} nodes={nodes} />
    </NodeCanvasEngineProvider>
  );
  const canvas = container.querySelector('canvas') as HTMLElement;
  const area = canvas.nextElementSibling as HTMLElement;
  const at = () => engine.getViewport().x;

  // The right and the middle button drag it too
  for (const [button, buttons] of [
    [0, 1],
    [1, 4],
    [2, 2],
  ]) {
    const before = at();
    fireEvent.mouseDown(area, { button, buttons });
    fireEvent.mouseMove(document.body, { clientX: 20, buttons });
    expect(at()).not.toBe(before);
    const cover = document.querySelector<HTMLElement>('[data-drag-cover]');
    expect(cover?.style.cursor).toBe('grabbing');
    // The page gets no click of it: it was let go over the cover
    fireEvent.mouseUp(cover as HTMLElement, { button });
    expect(document.querySelector('[data-drag-cover]')).toBeNull();

    const moved = at();
    fireEvent.click(area);
    expect(at()).toBe(moved);
    fireEvent.click(canvas, { clientX: 5 });
    expect(at()).not.toBe(moved);
  }
  jest.restoreAllMocks();
});

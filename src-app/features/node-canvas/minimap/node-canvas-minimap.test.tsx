/** What the minimap draws again for */
import { act, render } from '@testing-library/react';
import type { SheetFrame } from '@shared/format/common/frames';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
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

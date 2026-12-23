/** The wheel with a key held, over something that scrolls: what zooms on a Mac and elsewhere */
import { fireEvent, render, screen } from '@testing-library/react';
import { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { NodeCanvas } from './node-canvas';

let mockOnMac = false;
jest.mock('@ui/menu/utils', () => ({
  ...jest.requireActual<object>('@ui/menu/utils'),
  get shownOnMac() {
    return mockOnMac;
  },
}));

const ignore = () => undefined;

/** Whether the wheel over a scrolling box in a node zooms the canvas */
function zooms(keys: { ctrlKey?: boolean; metaKey?: boolean }): boolean {
  const engine = new NodeCanvasEngine();
  const zoomAt = jest.spyOn(engine, 'zoomAt').mockImplementation(ignore);
  const { unmount } = render(
    <NodeCanvasEngineProvider engine={engine}>
      <NodeCanvas
        nodes={[{ id: 'n', x: 0, y: 0 }]}
        edges={[]}
        renderNode={({ id }) => (
          <div key={id} data-testid="scrolls" style={{ overflowY: 'auto' }} />
        )}
        edgeColor={() => ''}
        background=""
        renderScale={1}
        spacePressed={false}
        dragLock={false}
        connectionState={null}
        onSpacePressedChange={ignore}
        onConnectionStateChange={ignore}
        onHoveredPortChange={ignore}
        sheetKey=""
        selection={{ color: '', selected: () => [], set: ignore }}
        onNodesToFront={ignore}
        onNodesMove={ignore}
        onConnectionDrop={ignore}
      />
    </NodeCanvasEngineProvider>
  );
  const box = screen.getByTestId('scrolls');
  Object.defineProperties(box, { scrollHeight: { value: 300 }, clientHeight: { value: 100 } });
  fireEvent.wheel(box, { deltaY: 100, ...keys });
  const zoomed = zoomAt.mock.calls.length > 0;
  unmount();
  return zoomed;
}

it.each([
  { system: 'a Mac', onMac: true, cmd: true },
  { system: 'Windows and Linux', onMac: false, cmd: false },
])('on $system: Ctrl zooms, Cmd or the Windows key: $cmd', ({ onMac, cmd }) => {
  mockOnMac = onMac;
  expect(zooms({})).toBe(false);
  // A trackpad's pinch too
  expect(zooms({ ctrlKey: true })).toBe(true);
  expect(zooms({ metaKey: true })).toBe(cmd);
});

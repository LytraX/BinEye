/** Escape during a wire's drag, on a canvas of its own */
import type { Edge } from '@shared/domain/edges';
import { fireEvent, render, screen } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { NodeShell } from '../nodes/node-shell';
import { NodeCanvas } from './node-canvas';
import { moveMouse, press, pressKey, release, setUpPage } from './several-nodes-test-utils';

const ignore = () => undefined;
const NODES = [
  { id: 'a', x: 0, y: 0 },
  { id: 'b', x: 300, y: 0 },
];
const WIRE: Edge = { from: { node: 'a', port: 'out' }, to: { node: 'b', port: 'in' } };
const dropped = jest.fn();
const state = jest.fn();

const show = (edges: Edge[]) =>
  render(
    <NodeCanvasEngineProvider engine={new NodeCanvasEngine()}>
      <NodeCanvas
        nodes={NODES}
        edges={edges}
        renderNode={(node, handlers) => (
          <NodeShell key={node.id} node={node}>
            <i
              data-testid={`${node.id}-in`}
              onMouseDown={e => handlers.onConnectionMouseDown(e, node.id, 'in', 'receiver')}
            />
            <i
              data-testid={`${node.id}-out`}
              onMouseDown={e => handlers.onConnectionMouseDown(e, node.id, 'out', 'transmitter')}
            />
          </NodeShell>
        )}
        edgeColor={() => ''}
        background=""
        renderScale={1}
        spacePressed={false}
        dragLock={false}
        connectionState={null}
        onSpacePressedChange={ignore}
        onConnectionStateChange={state}
        onHoveredPortChange={ignore}
        sheetKey=""
        selection={{ color: 'red', selected: () => [], set: ignore, settled: ignore }}
        onNodesToFront={ignore}
        onNodesMove={ignore}
        onNodeDragRefused={ignore}
        onConnectionDrop={dropped}
      />
    </NodeCanvasEngineProvider>
  );

beforeAll(setUpPage);
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  dropped.mockClear();
  state.mockClear();
});

describe.each([
  ['a new wire', 'a-out', []],
  ['a wire taken from its input', 'b-in', [WIRE]],
])('%s', (_, port, edges) => {
  it('is dropped at the release', () => {
    show(edges);
    press(screen.getByTestId(port));
    moveMouse(500, 400);
    release(500, 400);
    expect(dropped).toHaveBeenCalledTimes(1);
    expect(state).toHaveBeenLastCalledWith(null);
  });

  it('is given up with Escape, and its release does nothing', () => {
    show(edges);
    const outer = jest.fn();
    window.addEventListener('keydown', outer);
    press(screen.getByTestId(port));
    moveMouse(500, 400);
    expect(state).toHaveBeenLastCalledWith(expect.objectContaining({ nodeId: 'a' }));
    pressKey('Escape');
    expect(state).toHaveBeenLastCalledWith(null);
    release(500, 400);
    fireEvent.click(document.body);
    expect(dropped).not.toHaveBeenCalled();
    // The sheet's own Escape would clear the selection
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outer);
  });
});

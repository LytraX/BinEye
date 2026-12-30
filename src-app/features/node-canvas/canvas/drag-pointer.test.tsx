/** What a drag shows as its pointer, whatever it's over, and the whole pixels it ends on */
import { fireEvent, render, screen } from '@testing-library/react';
import { NodeCanvasEngineProvider } from '../engine/engine-context';
import { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { WIRE_DROP_CELL, WIRE_OVER, WireDropCell } from '../components/wire-cell';
import { NodeShell } from '../nodes/node-shell';
import { NodeCanvas } from './node-canvas';
import { moveMouse, press, pressKey, release, setUpPage } from './several-nodes-test-utils';

const ignore = () => undefined;
const moved = jest.fn();
const dropped = jest.fn();
let engine: NodeCanvasEngine;
/** What the browser finds at a point, topmost first */
let at: Element[] = [];

const cover = () => document.querySelector<HTMLElement>('[data-drag-cover]');
const cell = () => document.querySelector(`[${WIRE_DROP_CELL}]`) as Element;

beforeAll(setUpPage);
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  jest.clearAllMocks();
  engine = new NodeCanvasEngine();
  engine.setViewport({ x: 0, y: 0, zoom: 1.5 }, { commit: false });
  document.elementsFromPoint = () => [cover(), ...at].filter(el => el !== null);
  render(
    <NodeCanvasEngineProvider engine={engine}>
      <NodeCanvas
        nodes={[
          { id: 'a', x: 0, y: 0 },
          { id: 'b', x: 300, y: 0 },
        ]}
        edges={[]}
        renderNode={(node, handlers) => (
          <NodeShell key={node.id} node={node}>
            <b data-testid={node.id} onMouseDown={e => handlers.onDragStart(e, node.id)} />
            <i
              data-testid={`${node.id}-out`}
              onMouseDown={e => handlers.onConnectionMouseDown(e, node.id, 'out', 'transmitter')}
            />
            {node.id === 'b' && <WireDropCell target="value">1</WireDropCell>}
          </NodeShell>
        )}
        edgeColor={() => ''}
        background=""
        renderScale={1}
        spacePressed={false}
        dragLock
        connectionState={null}
        onSpacePressedChange={ignore}
        onConnectionStateChange={ignore}
        onHoveredPortChange={ignore}
        sheetKey=""
        selection={{ color: 'red', selected: () => [], set: ignore, settled: ignore }}
        onNodesToFront={ignore}
        onNodesMove={moved}
        onConnectionDrop={dropped}
      />
    </NodeCanvasEngineProvider>
  );
  at = [cell()];
});

it('moves a node under one pointer, onto whole pixels of a zoomed sheet', () => {
  press(screen.getByTestId('a'));
  expect(cover()).toBeNull();
  moveMouse(10, 20);
  expect(cover()?.style.cursor).toBe('move');
  expect(engine.getNodePosition('a')?.x).toBeCloseTo(6.67);
  release();
  expect(cover()).toBeNull();
  expect(moved).toHaveBeenCalledWith([{ id: 'a', x: 7, y: 13 }]);
  expect(engine.getNodePosition('a')).toEqual({ x: 7, y: 13 });
});

it('zooms at the wheel during a drag of a node', () => {
  press(screen.getByTestId('a'));
  moveMouse(10, 20);
  fireEvent.wheel(cover() as Element, { deltaY: 100 });
  expect(engine.getViewport().zoom).toBeLessThan(1.5);
  release();
});

it('draws a wire with the arrow, and with the crosshair over a port', () => {
  const port = { nodeId: 'b', portId: 'in', x: 300, y: 20, relX: 0, angle: 180 };
  jest.spyOn(engine, 'getWorldPorts').mockReturnValue([{ ...port, type: 'receiver' }]);
  press(screen.getByTestId('a-out'));
  moveMouse(200, 200);
  expect(cover()?.style.cursor).toBe('default');
  moveMouse(450, 30);
  expect(cover()?.style.cursor).toBe('crosshair');
  moveMouse(200, 200);
  expect(cover()?.style.cursor).toBe('default');
  pressKey('Escape');
  expect(cover()).toBeNull();
});

it('marks the cell under a dragged wire, and drops the wire on it', () => {
  jest.spyOn(engine, 'nodeNear').mockReturnValue('b');
  /** The browser gives a move to what is topmost */
  const moveOver = (x: number, y: number) =>
    fireEvent.mouseMove(cover() ?? at[0], { clientX: x, clientY: y, buttons: 1 });
  press(screen.getByTestId('a-out'));
  moveOver(460, 30);
  expect(cell().hasAttribute(WIRE_OVER)).toBe(true);
  at = [document.body];
  moveOver(200, 200);
  expect(cell().hasAttribute(WIRE_OVER)).toBe(false);
  at = [cell()];
  moveOver(460, 30);
  fireEvent.mouseUp(cover() as Element, { clientX: 460, clientY: 30 });
  expect(cell().hasAttribute(WIRE_OVER)).toBe(false);
  expect(dropped).toHaveBeenCalledWith(expect.objectContaining({ releaseTarget: cell() }));
});

it('puts a node chosen for a wire on whole pixels, its socket within one of the release', () => {
  const root = document.querySelector('[data-node-canvas-node="b"]') as HTMLElement;
  const def = { id: 'in', x: 0, y: 0.4, type: 'receiver', positionMode: 'relative' } as const;
  engine.attachNodeBody('b', root, [def]);
  engine.placeNodeWithPortAt('b', 'in', { x: 493.195, y: 369.406 });
  const { x, y } = engine.getNodePosition('b') ?? { x: NaN, y: NaN };
  expect([x, y].every(Number.isInteger)).toBe(true);
  const socket = engine.getPortWorld('b', 'in');
  expect(Math.abs((socket?.x ?? NaN) - 493.195)).toBeLessThanOrEqual(0.5);
  expect(Math.abs((socket?.y ?? NaN) - 369.406)).toBeLessThanOrEqual(0.5);
});

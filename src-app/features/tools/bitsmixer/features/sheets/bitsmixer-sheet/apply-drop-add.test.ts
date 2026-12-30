import { landingSocket } from '@features/node-canvas/canvas/drop-place';
import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import type { Point } from '@shared/domain/geometry';
import { twinPortId } from '@shared/domain/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { type NewNode } from '@shared/tools/bitsmixer/edit/new-node';
import { applyDropAdd } from './apply-drop-add';
import type { DropDrag } from './drop-add';

describe('landingSocket', () => {
  const origin = { x: 120, y: 80 };

  it.each([
    ['straight down', 0, 40, 'twin'],
    ['down-left', -90, 40, 'twin'],
    ['down-right at 45 degrees', 40, 40, 'twin'],
    ['farther right than down', 41, 40, 'side'],
    ['straight right', 40, 0, 'side'],
    ['straight up', 0, -40, 'side'],
  ] as const)('handles %s from an output and its mirror from an input', (_, dx, dy, socket) => {
    expect(landingSocket(origin, { x: origin.x + dx, y: origin.y + dy }, 'output', true)).toBe(
      socket
    );
    expect(landingSocket(origin, { x: origin.x - dx, y: origin.y - dy }, 'input', true)).toBe(
      socket
    );
  });

  it('uses the side when the new port has no twin', () => {
    expect(landingSocket(origin, { x: origin.x, y: origin.y + 40 }, 'output', false)).toBe('side');
    expect(landingSocket(origin, { x: origin.x, y: origin.y - 40 }, 'input', false)).toBe('side');
  });
});

/** Give the canvas engine a measurable node with one port. */
function measurePort(
  engine: NodeCanvasEngine,
  id: string,
  port: DropOnEmpty['port'],
  twins: boolean
) {
  const element = document.createElement('div');
  Object.defineProperties(element, {
    offsetWidth: { value: 120 },
    offsetHeight: { value: 80 },
  });
  jest.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 120, 80));
  engine.attachNodeBody(
    id,
    element,
    [{ id: port.port, type: port.type, x: port.type === 'receiver' ? 0 : 1, y: 0.5 }],
    undefined,
    { twins }
  );
  engine.attachNode(id, element);
}

describe('applyDropAdd', () => {
  const op: NewNode = { kind: 'op', op: 'encode.base64.decode' };
  let engine: NodeCanvasEngine;

  beforeEach(() => {
    useSheetStore.getState().reset();
    engine = new NodeCanvasEngine();
  });

  afterEach(() => {
    engine.destroy();
    useSheetStore.getState().reset();
  });

  const cases: {
    name: string;
    direction: DropDrag['direction'];
    draggedTwin: boolean;
    delta: Point;
    landingTwin: boolean;
    candidate?: NewNode;
  }[] = [
    {
      name: 'bottom to top',
      direction: 'output',
      draggedTwin: true,
      delta: { x: 0, y: 160 },
      landingTwin: true,
    },
    {
      name: 'bottom to left',
      direction: 'output',
      draggedTwin: true,
      delta: { x: 160, y: 40 },
      landingTwin: false,
    },
    {
      name: 'right to top',
      direction: 'output',
      draggedTwin: false,
      delta: { x: 0, y: 160 },
      landingTwin: true,
    },
    {
      name: 'top from bottom',
      direction: 'input',
      draggedTwin: true,
      delta: { x: 0, y: -160 },
      landingTwin: true,
    },
    {
      name: 'top from right',
      direction: 'input',
      draggedTwin: true,
      delta: { x: -160, y: -40 },
      landingTwin: false,
    },
    {
      name: 'left from bottom',
      direction: 'input',
      draggedTwin: false,
      delta: { x: 0, y: -160 },
      landingTwin: true,
    },
    {
      name: 'left from Tree record',
      direction: 'input',
      draggedTwin: false,
      delta: { x: 0, y: -160 },
      landingTwin: false,
      candidate: { kind: 'tree' },
    },
    {
      name: 'bottom to Reroute',
      direction: 'output',
      draggedTwin: true,
      delta: { x: 0, y: 160 },
      landingTwin: false,
      candidate: { kind: 'reroute' },
    },
  ];

  it.each(cases)('wires $name and places the landing socket at the release', testCase => {
    const { direction, draggedTwin, delta, landingTwin, candidate = op } = testCase;
    const forward = direction === 'output';
    const draggedType = candidate.kind === 'tree' ? 'record' : 'bytes';
    const start = { x: 100.25, y: 200.5 };
    const draggedId = useSheetStore
      .getState()
      .addNode(candidate.kind === 'tree' ? { kind: 'monitor.tree' } : op, start);
    const draggedPort = {
      node: draggedId,
      port: forward ? 'out' : 'in',
      type: forward ? ('transmitter' as const) : ('receiver' as const),
      ...(draggedTwin ? { twin: true } : {}),
    };
    engine.setNodePosition(draggedId, start.x, start.y);
    measurePort(engine, draggedId, draggedPort, true);
    const origin = engine.getPortWorld(
      draggedId,
      draggedTwin ? twinPortId(draggedPort.port) : draggedPort.port
    );
    if (!origin) throw new Error('The dragged socket was not measured');
    const world = { x: origin.x + delta.x, y: origin.y + delta.y };
    const landing = forward ? 'in' : 'out';
    const drag: DropDrag = forward
      ? { direction, carried: draggedType }
      : { direction, port: { id: 'in', type: draggedType, direction: 'in' } };

    applyDropAdd(engine, { port: draggedPort, origin, world, client: world }, drag, {
      entry: { key: candidate.kind, title: candidate.kind },
      node: candidate,
      landing,
    });

    const { nodes, edges } = useSheetStore.getState();
    expect(nodes).toHaveLength(2);
    const id = nodes[1].id;
    const a = { node: draggedId, port: draggedPort.port };
    const b = { node: id, port: landing };
    const [fromTwin, toTwin] = forward ? [draggedTwin, landingTwin] : [landingTwin, draggedTwin];
    expect(edges).toEqual([
      {
        from: forward ? a : b,
        to: forward ? b : a,
        ...(fromTwin ? { fromTwin: true } : {}),
        ...(toTwin ? { toTwin: true } : {}),
      },
    ]);

    expect(engine.alignPending(id)).toBe(true);
    measurePort(
      engine,
      id,
      { node: id, port: landing, type: forward ? 'receiver' : 'transmitter' },
      candidate.kind !== 'tree' && candidate.kind !== 'reroute'
    );
    // The node stands on a whole pixel, so its socket is within half of one from the release
    const socket = engine.getPortWorld(id, landingTwin ? twinPortId(landing) : landing);
    if (!socket) throw new Error('The landing socket was not measured');
    expect(Math.abs(socket.x - world.x)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(socket.y - world.y)).toBeLessThanOrEqual(0.5);
    const { x, y } = useSheetStore.getState().nodes[1];
    expect([x, y].every(Number.isInteger)).toBe(true);
    expect(engine.getNodePosition(id)).toEqual({ x, y });
    expect(useSheetStore.getState().nodes[0]).toMatchObject(start);
  });
});

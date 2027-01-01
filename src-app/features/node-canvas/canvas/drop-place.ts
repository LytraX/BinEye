/**
 * Where a node chosen for a wire let go on empty canvas goes, the same in every tool: its landing
 * socket is on the point of the release, to the pixel, on the side or the twin edge by the way the
 * wire came. The node is added near the point first (`heldCorner`), then put there once it's
 * measured, and the tool's own copy of its place follows in the same step.
 */
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { Point } from '@shared/domain/geometry';
import { twinPortId } from '@shared/domain/ports';
import { socketsOf, type EdgeSockets, type PortRef } from '@shared/domain/edges';
import type { DropOnEmpty } from './node-canvas';

/** The way a wire was drawn: from an output, or backwards from an input */
export type DropDirection = 'output' | 'input';

export function dropDirection(drop: DropOnEmpty): DropDirection {
  return drop.port.type === 'transmitter' ? 'output' : 'input';
}

/**
 * How many times as far down as right a wire goes before it lands on a top twin. One from a side
 * socket leaves sideways, so it turns to come in from above: that is for a node nearly under it
 */
const STEEP = { side: 3, twin: 1 };

/**
 * Choose the new node's socket from the release direction in world coordinates: a wire drawn steeply
 * down lands on a top twin, one drawn backwards steeply up on a bottom twin.
 */
export function landingSocket(
  { origin, port }: Pick<DropOnEmpty, 'origin' | 'port'>,
  release: Point,
  hasTwin: boolean
): 'side' | 'twin' {
  if (!hasTwin || !origin) return 'side';
  // Backwards it's the same wire seen from its other end
  const way = port.type === 'transmitter' ? 1 : -1;
  const right = (release.x - origin.x) * way;
  const down = (release.y - origin.y) * way;
  const steep = STEEP[port.twin ? 'twin' : 'side'];
  return down > 0 && right * steep <= down ? 'twin' : 'side';
}

/** The corner of a new node held at `at` by its header, as a drag from the sidebar holds it */
export function heldCorner(at: Point, size: { width: number; height: number }): Point {
  return {
    x: Math.round(at.x - Math.min(40, size.width / 2)),
    y: Math.round(at.y - Math.min(12, size.height / 2)),
  };
}

/** The sockets of a drop's wire: the dragged end keeps its own, the new node's has the landing one */
export function socketsOfDrop(drop: DropOnEmpty, landingTwin: boolean): EdgeSockets {
  const dragged = drop.port.twin || undefined;
  const landing = landingTwin || undefined;
  return dropDirection(drop) === 'output'
    ? socketsOf({ fromTwin: dragged, toTwin: landing })
    : socketsOf({ fromTwin: landing, toTwin: dragged });
}

/** Put the landing socket of the new node on the release point, and tell the tool its place */
export function placeLanding(
  engine: NodeCanvasEngine,
  landing: PortRef,
  landingTwin: boolean,
  at: Point,
  onPlaced: (at: Point) => void
) {
  engine.placeNodeWithPortAt(
    landing.node,
    landingTwin ? twinPortId(landing.port) : landing.port,
    at
  );
  whenPlaced(engine, landing.node, onPlaced);
}

/**
 * `placeNodeWithPortAt` moves the node the instant its landing port is known — for a new node,
 * at its first measurement. The tool's copy must follow at the same step, or the document would
 * keep the rough position. This listens for that one node until the place has happened.
 */
export function whenPlaced(engine: NodeCanvasEngine, id: string, onPlaced: (at: Point) => void) {
  const placed = () => {
    const at = engine.getNodePosition(id);
    if (at) onPlaced({ x: at.x, y: at.y });
  };
  if (!engine.alignPending(id)) {
    placed();
    return;
  }
  const off = engine.subscribeLayout(() => {
    if (engine.alignPending(id)) return;
    off();
    placed();
  });
}

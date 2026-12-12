import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { twinPortId, type Point } from '@features/node-canvas/geometry/ports';
import { socketsOf } from '@features/node-canvas/graph/edges';
import { hasTwinSockets } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { DropCandidate, DropDrag } from './drop-add';
import { keepStoreInStepWithEngine, roughAt } from './place-new';

/** Choose the new node's socket from the release direction in world coordinates. */
export function landingSocket(
  dragged: Point | null,
  release: Point,
  direction: DropDrag['direction'],
  hasTwin: boolean
): 'side' | 'twin' {
  if (!hasTwin || !dragged) return 'side';
  const dx = release.x - dragged.x;
  const dy = release.y - dragged.y;
  if (direction === 'output') return dy > 0 && dx <= dy ? 'twin' : 'side';
  return dy < 0 && dx >= dy ? 'twin' : 'side';
}

/** Place the chosen socket at the release point and keep the dragged end on its own socket. */
export function applyDropAdd(
  engine: NodeCanvasEngine,
  drop: DropOnEmpty,
  drag: DropDrag,
  candidate: DropCandidate
) {
  const { node, port, twin } = drop.port;
  const landingTwin =
    landingSocket(drop.origin, drop.world, drag.direction, hasTwinSockets(candidate.node.kind)) ===
    'twin';
  const id = useSheetStore.getState().addNode(candidate.node, roughAt(candidate.node, drop.world));
  if (!id) return;
  const landing = { node: id, port: candidate.landing };
  const store = useSheetStore.getState();
  const origin = { node, port };
  const draggedTwin = twin || undefined;
  const newTwin = landingTwin || undefined;
  const connected =
    drag.direction === 'output'
      ? store.connect(origin, landing, socketsOf({ fromTwin: draggedTwin, toTwin: newTwin }))
      : store.connect(landing, origin, socketsOf({ fromTwin: newTwin, toTwin: draggedTwin }));
  if (!connected) {
    store.removeNode(id);
    return;
  }
  engine.placeNodeWithPortAt(id, landingTwin ? twinPortId(landing.port) : landing.port, drop.world);
  keepStoreInStepWithEngine(engine, id);
}

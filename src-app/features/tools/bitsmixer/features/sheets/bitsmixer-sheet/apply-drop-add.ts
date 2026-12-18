import {
  landingSocket,
  placeLanding,
  socketsOfDrop,
} from '@features/node-canvas/canvas/drop-place';
import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { hasTwinSockets } from '@shared/tools/bitsmixer/edit/wires';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { DropCandidate, DropDrag } from './drop-add';
import { followPlace, roughAt } from './place-new';

/** Place the chosen socket at the release point and keep the dragged end on its own socket. */
export function applyDropAdd(
  engine: NodeCanvasEngine,
  drop: DropOnEmpty,
  drag: DropDrag,
  candidate: DropCandidate
) {
  const { node, port } = drop.port;
  const landingTwin =
    landingSocket(drop.origin, drop.world, drag.direction, hasTwinSockets(candidate.node.kind)) ===
    'twin';
  const id = useSheetStore.getState().addNode(candidate.node, roughAt(candidate.node, drop.world));
  if (!id) return;
  const landing = { node: id, port: candidate.landing };
  const store = useSheetStore.getState();
  const origin = { node, port };
  const sockets = socketsOfDrop(drop, landingTwin);
  const connected =
    drag.direction === 'output'
      ? store.connect(origin, landing, sockets)
      : store.connect(landing, origin, sockets);
  if (!connected) {
    store.removeNode(id);
    return;
  }
  const follow = followPlace(id);
  placeLanding(engine, landing, landingTwin, drop.world, at => {
    follow(at);
    engine.revealHeader(id);
  });
}

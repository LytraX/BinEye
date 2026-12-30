/**
 * Dragging nodes by a header or a Reroute's dot: the node pressed, or all the selected when it is one
 * of them. The engine moves them; the tool is told once, on drop.
 */
import type React from 'react';
import { useCallback } from 'react';
import { wholePlace } from '@shared/domain/geometry';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { CanvasNode } from '../nodes/types';
import { isDragFrom, preventSelectionStart, type PointerSession } from '@ui/pointer-session';
import { clickPressed, pressWaits, type CanvasSelection } from './selection';

/** A node's new top-left corner */
export interface NodeMove {
  id: string;
  x: number;
  y: number;
}

export interface NodeDragProps {
  nodes: readonly CanvasNode[];
  /** Another one when another sheet is shown: node ids can repeat from sheet to sheet */
  sheetKey: string | number;
  spacePressed: boolean;
  selection: CanvasSelection;
  /** The nodes of a drag that starts, or the one clicked: they come to the front, in their order */
  onNodesToFront: (ids: readonly string[]) => void;
  /** The dragged nodes were dropped at new places: one change, however many they are */
  onNodesMove: (moves: readonly NodeMove[]) => void;
  /** The sheet is read-only: called at a drag's start, and nothing moves */
  onNodeDragRefused?: () => void;
}

export function useNodeDrag(
  engine: NodeCanvasEngine,
  latest: React.RefObject<NodeDragProps>,
  startSession: (session: PointerSession) => void,
  setBusy: () => void
) {
  return useCallback(
    (e: React.MouseEvent, nodeId: string) => {
      const { nodes, sheetKey, spacePressed, selection } = latest.current;
      if (e.button !== 0 || spacePressed) return;
      e.stopPropagation();
      preventSelectionStart(e);

      const start = { clientX: e.clientX, clientY: e.clientY };
      const pointer = engine.screenToWorld(e.clientX, e.clientY);
      const selected = selection.selected();
      const pressed = selected.includes(nodeId) ? selected : [nodeId];
      // From the pointer to each node's corner
      const offsets = nodes.flatMap(({ id }) => {
        const at = pressed.includes(id) ? engine.getNodePosition(id) : null;
        return at ? [{ id, x: pointer.x - at.x, y: pointer.y - at.y }] : [];
      });
      if (!offsets.length) return;

      const several = offsets.length > 1;
      const { onNodeDragRefused } = latest.current;
      let dragging = !several && !pressWaits() && !onNodeDragRefused;
      if (dragging) latest.current.onNodesToFront([nodeId]);
      let world: { x: number; y: number } | null = null;

      // A node taken away meanwhile (an undo, an agent's edit) is left out by the engine and the store
      const sameSheet = () => latest.current.sheetKey === sheetKey;
      const places = (at: { x: number; y: number }) =>
        sameSheet() ? offsets.map(({ id, x, y }) => ({ id, x: at.x - x, y: at.y - y })) : [];

      startSession({
        cursor: { from: start, is: 'move', host: engine.getContainer() },
        onMove(ev) {
          if (!dragging) {
            if (!isDragFrom(start, ev)) return;
            dragging = true;
            if (onNodeDragRefused) onNodeDragRefused();
            else latest.current.onNodesToFront(offsets.map(({ id }) => id));
          }
          if (onNodeDragRefused) return;
          setBusy();
          world = engine.screenToWorld(ev.clientX, ev.clientY);
          engine.setNodePositions(places(world));
        },
        onEnd(event) {
          if (world) {
            // A sheet that is zoomed in or out gives fractions
            const moves = places(world).map(({ id, ...at }) => ({ id, ...wholePlace(at) }));
            engine.setNodePositions(moves);
            if (moves.length) latest.current.onNodesMove(moves);
          } else if (!dragging && event.type === 'mouseup') {
            // Not after an Escape or an undo that took the node out of the selection meanwhile
            if (!sameSheet() || !selection.selected().includes(nodeId)) return;
            clickPressed();
            latest.current.onNodesToFront([nodeId]);
          }
        },
        // Back to where they were
        onEscape() {
          if (world && sameSheet()) {
            const ids = new Set(offsets.map(({ id }) => id));
            engine.setNodePositions(latest.current.nodes.filter(({ id }) => ids.has(id)));
          }
          return true;
        },
      });
    },
    [engine, latest, startSession, setBusy]
  );
}

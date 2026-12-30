/**
 * Moving and resizing a frame. The engine moves it, with what is in it, and the tool is told once, on
 * the release: one change of its sheet, however many nodes went along.
 */
import type React from 'react';
import { useMemo } from 'react';
import { wholePlace } from '@shared/domain/geometry';
import {
  framesInFrame,
  nodesInFrame,
  resizedFrame,
  type FrameEdge,
  type FramePlace,
} from '@shared/domain/frames';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import { isDragFrom, preventSelectionStart, type PointerSession } from '@ui/pointer-session';
import type { NodeDragProps, NodeMove } from '../canvas/use-node-drag';
import type { CanvasFrames } from './canvas-frames';

/** Each edge's own (frame-layer.module.scss) */
const EDGE_CURSOR: Record<FrameEdge, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

interface FrameGestureProps
  extends Pick<NodeDragProps, 'nodes' | 'sheetKey' | 'spacePressed' | 'onNodeDragRefused'> {
  frames?: CanvasFrames;
}

export interface FrameGestures {
  onBarDown: (e: React.MouseEvent, id: string) => void;
  onEdgeDown: (e: React.MouseEvent, id: string, edge: FrameEdge) => void;
}

export function useFrameGestures(
  engine: NodeCanvasEngine,
  latest: React.RefObject<FrameGestureProps>,
  startSession: (session: PointerSession) => void,
  setBusy: () => void
): FrameGestures {
  return useMemo(() => {
    interface Gesture {
      move(dx: number, dy: number, e: MouseEvent): void;
      drop(frames: CanvasFrames): void;
      /** The nodes it moved go back */
      undo?(): void;
    }

    const start = (
      e: React.MouseEvent,
      id: string,
      cursor: string,
      gesture: () => Gesture | null
    ) => {
      const { frames, sheetKey, spacePressed } = latest.current;
      if (e.button !== 0 || spacePressed || !frames) return;
      e.stopPropagation();
      preventSelectionStart(e);
      const pressed = { clientX: e.clientX, clientY: e.clientY };
      const from = engine.screenToWorld(e.clientX, e.clientY);
      let running: Gesture | null = null;
      let dragging = false;
      const sameSheet = () => latest.current.sheetKey === sheetKey;
      const showSaved = () => {
        running?.undo?.();
        engine.setFramePlaces(
          frames.list().map(({ id, x, y, width, height }) => ({ id, x, y, width, height }))
        );
      };

      startSession({
        cursor: { from: pressed, is: cursor, host: engine.getContainer() },
        onMove(ev) {
          if (!dragging) {
            if (!isDragFrom(pressed, ev)) return;
            dragging = true;
            const { onNodeDragRefused } = latest.current;
            if (onNodeDragRefused) onNodeDragRefused();
            else running = gesture();
          }
          if (!running || !sameSheet()) return;
          setBusy();
          const at = engine.screenToWorld(ev.clientX, ev.clientY);
          running.move(at.x - from.x, at.y - from.y, ev);
        },
        onEnd() {
          if (!running || !sameSheet()) return;
          const saved = frames.list();
          // An undo or an agent's edit can take the frame away while it is held
          if (saved.some(frame => frame.id === id)) running.drop(frames);
          if (frames.list() === saved) showSaved();
        },
        onEscape() {
          if (running && sameSheet()) showSaved();
          return true;
        },
      });
    };

    return {
      onBarDown: (e, id) =>
        start(e, id, 'move', () => {
          const all = engine.getFrameRects();
          const frame = all.find(f => f.id === id);
          if (!frame) return null;
          const rects = engine.getNodeRects();
          const nodes = nodesInFrame(frame, rects).flatMap(node => {
            const at = rects.get(node);
            return at ? [{ id: node, x: at.x, y: at.y }] : [];
          });
          const inner = framesInFrame(frame, all);
          let places: FramePlace[] = [];
          let moves: NodeMove[] = [];
          return {
            move(dx, dy, ev) {
              // Alt: the frame alone, and what was in it is back where it was
              const [ix, iy] = ev.altKey ? [0, 0] : [dx, dy];
              const inside = inner.map(f => ({ ...f, x: f.x + ix, y: f.y + iy }));
              const moved = { ...frame, x: frame.x + dx, y: frame.y + dy };
              const nodesTo = nodes.map(n => ({ id: n.id, x: n.x + ix, y: n.y + iy }));
              engine.setFramePlaces([moved, ...inside]);
              engine.setNodePositions(nodesTo);
              places = ev.altKey ? [moved] : [moved, ...inside];
              moves = ev.altKey ? [] : nodesTo;
            },
            drop(frames) {
              const nodesTo = moves.map(({ id, ...at }) => ({ id, ...wholePlace(at) }));
              engine.setNodePositions(nodesTo);
              frames.actions().moveFrames(places, nodesTo);
            },
            undo() {
              const inside = new Set(nodes.map(n => n.id));
              engine.setNodePositions(latest.current.nodes.filter(n => inside.has(n.id)));
            },
          };
        }),

      onEdgeDown: (e, id, edge) =>
        start(e, id, EDGE_CURSOR[edge], () => {
          const frame = engine.getFrameRects().find(f => f.id === id);
          if (!frame) return null;
          let place = frame;
          return {
            move(dx, dy) {
              place = { id, ...resizedFrame(frame, edge, dx, dy) };
              engine.setFramePlaces([place]);
            },
            drop: frames => frames.actions().changeFrame(id, 'resizeFrame', { place }),
          };
        }),
    };
  }, [engine, latest, startSession, setBusy]);
}

/**
 * A press on an entry: let go where it was pressed it's a click; moved, it's a drag, whose ghost
 * follows the pointer and which counts when it's let go over the sheet's canvas.
 */
import { useState, type MouseEvent as ReactMouseEvent } from 'react';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { Point } from '@shared/domain/geometry';

/** A drag must move this far before it's a drag, not a click */
const DRAG_THRESHOLD = 4;

/** Where an entry was let go on the canvas */
export interface EntryDrop {
  /** The pointer on the sheet */
  world: Point;
  /** The pointer in the window */
  client: Point;
}

export function useEntryDrag<E>(
  engine: NodeCanvasEngine,
  onClick: (entry: E, row: HTMLElement) => void,
  onDrop: (entry: E, at: EntryDrop) => void
) {
  const [ghost, setGhost] = useState<{ entry: E; x: number; y: number } | null>(null);

  const onPress = (e: ReactMouseEvent<HTMLElement>, entry: E) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const row = e.currentTarget;
    const start = { x: e.clientX, y: e.clientY };
    let dragging = false;
    const move = (ev: MouseEvent) => {
      if ((ev.buttons & 1) === 0) return end(ev);
      if (!dragging && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) > DRAG_THRESHOLD) {
        dragging = true;
      }
      if (dragging) setGhost({ entry, x: ev.clientX, y: ev.clientY });
    };
    const end = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', end);
      setGhost(null);
      if (!dragging) {
        onClick(entry, row);
        return;
      }
      const target = document.elementFromPoint(ev.clientX, ev.clientY);
      const container = engine.getContainer();
      if (container && target && container.contains(target)) {
        onDrop(entry, {
          world: engine.screenToWorld(ev.clientX, ev.clientY),
          client: { x: ev.clientX, y: ev.clientY },
        });
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
  };

  return { ghost, onPress };
}

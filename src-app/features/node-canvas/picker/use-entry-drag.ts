/**
 * A press on an entry: let go where it was pressed it's a click; moved, it's a drag, whose ghost
 * follows the pointer and which counts when it's let go over the sheet's canvas. Escape gives it up.
 */
import { useState, type MouseEvent as ReactMouseEvent } from 'react';
import { isDragFrom, trackPointer } from '@ui/pointer-session';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { Point } from '@shared/domain/geometry';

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
    const start = { clientX: e.clientX, clientY: e.clientY };
    let dragging = false;
    trackPointer(
      {
        cursor: { from: start, is: 'grabbing' },
        onMove(ev) {
          if (isDragFrom(start, ev)) dragging = true;
          if (dragging) setGhost({ entry, x: ev.clientX, y: ev.clientY });
        },
        // A release outside the window is told by the next move, without the button
        onEnd(ev) {
          if (!(ev instanceof MouseEvent) || ev.type === 'dragstart') return;
          if (!dragging) {
            onClick(entry, row);
            return;
          }
          const target = document.elementFromPoint(ev.clientX, ev.clientY);
          if (target && engine.getContainer()?.contains(target)) {
            onDrop(entry, {
              world: engine.screenToWorld(ev.clientX, ev.clientY),
              client: { x: ev.clientX, y: ev.clientY },
            });
          }
        },
        onEscape: () => true,
      },
      () => setGhost(null)
    );
  };

  return { ghost, onPress };
}

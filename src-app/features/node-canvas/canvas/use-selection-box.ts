/**
 * The selection box: a drag on the empty canvas selects the nodes the box touches. With Shift they join
 * those selected before it; without, when such a drag doesn't pan, the box makes a new selection. Its
 * frame is written to the DOM, so only the nodes that join or leave are drawn.
 */
import type React from 'react';
import { useCallback } from 'react';
import { rectsOverlap, type Rect } from '@shared/domain/placement';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { CanvasNode } from '../nodes/types';
import { onEmptyCanvas } from './empty-canvas';
import { isDragFrom, preventSelectionStart, type PointerSession } from '@ui/pointer-session';
import { clearedByPress, type CanvasSelection } from './selection';

/** The box between two corners, whichever they are */
export const boxBetween = (a: { x: number; y: number }, b: { x: number; y: number }): Rect => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

interface SelectionBoxProps {
  nodes: readonly CanvasNode[];
  sheetKey: string | number;
  selection: CanvasSelection;
  /** A drag without Shift pans */
  dragLock: boolean;
}

/** Gives the canvas's mouse down handler: true when the press can become a box */
export function useSelectionBox(
  engine: NodeCanvasEngine,
  frame: React.RefObject<HTMLElement | null>,
  latest: React.RefObject<SelectionBoxProps>,
  startSession: (session: PointerSession) => void,
  setBusy: () => void
) {
  return useCallback(
    (e: React.MouseEvent): boolean => {
      const { sheetKey, selection, dragLock } = latest.current;
      const adds = isShortcut(e, 'selection.box');
      if ((!adds && dragLock) || !onEmptyCanvas(e.target)) return false;
      preventSelectionStart(e);

      const before = adds ? selection.selected() : clearedByPress();
      const kept = adds ? before : [];
      const start = { clientX: e.clientX, clientY: e.clientY };
      const corner = engine.screenToWorld(e.clientX, e.clientY);
      let pointer = start;
      let drawing = false;

      // An undo or an agent's edit can take nodes away while the box is drawn
      const there = () => {
        const { nodes, sheetKey: now } = latest.current;
        return now === sheetKey ? nodes.map(node => node.id) : [];
      };
      const select = (box: Rect | null) => {
        const ids = there();
        const taken = ids.filter(id => {
          const rect = box && !kept.includes(id) && engine.getNodeRect(id);
          return rect && rectsOverlap(box, rect);
        });
        const next = [...(box ? kept : before).filter(id => ids.includes(id)), ...taken];
        const now = selection.selected();
        if (next.length !== now.length || next.some((id, i) => id !== now[i])) selection.set(next);
      };
      const draw = () => {
        const box = boxBetween(corner, engine.screenToWorld(pointer.clientX, pointer.clientY));
        const { x, y, zoom } = engine.getViewport();
        const element = frame.current;
        if (element) {
          element.hidden = false;
          element.style.transform = `translate(${box.x * zoom + x}px, ${box.y * zoom + y}px)`;
          element.style.width = `${box.width * zoom}px`;
          element.style.height = `${box.height * zoom}px`;
        }
        select(box);
      };
      // The wheel zooms under the pointer while the box is drawn: its first corner stays on the sheet
      const unsubscribe = engine.subscribeViewport(() => {
        if (drawing) draw();
      });
      const close = () => {
        unsubscribe();
        if (frame.current) frame.current.hidden = true;
      };

      startSession({
        onMove(ev) {
          if (!drawing && !isDragFrom(start, ev)) return;
          drawing = true;
          setBusy();
          pointer = { clientX: ev.clientX, clientY: ev.clientY };
          draw();
        },
        onEnd() {
          close();
          if (drawing) selection.settled?.();
        },
        onEscape() {
          close();
          select(null);
          return true;
        },
      });
      return true;
    },
    [engine, frame, latest, startSession, setBusy]
  );
}

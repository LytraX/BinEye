/**
 * The selection box: Shift and a drag on the empty canvas select the nodes the box touches, with those
 * selected before it. Its frame is written to the DOM, so only the nodes that join or leave are drawn.
 */
import type React from 'react';
import { useCallback } from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import type { NodeCanvasEngine } from '../engine/node-canvas-engine';
import type { CanvasNode } from '../nodes/types';
import { onEmptyCanvas } from './empty-canvas';
import { isDragFrom, preventSelectionStart, type PointerSession } from './pointer-session';
import type { CanvasSelection } from './selection';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box between two corners, whichever they are */
export const boxBetween = (a: { x: number; y: number }, b: { x: number; y: number }): Box => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
});

export const touches = (a: Box, b: Box): boolean =>
  a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;

interface SelectionBoxProps {
  nodes: readonly CanvasNode[];
  sheetKey: string | number;
  selection: CanvasSelection;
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
      if (!isShortcut(e, 'selection.box') || !onEmptyCanvas(e.target)) return false;
      preventSelectionStart(e);

      const { sheetKey, selection } = latest.current;
      const before = selection.selected();
      const start = { clientX: e.clientX, clientY: e.clientY };
      const corner = engine.screenToWorld(e.clientX, e.clientY);
      let pointer = start;
      let drawing = false;

      // An undo or an agent's edit can take nodes away while the box is drawn
      const there = () => {
        const { nodes, sheetKey: now } = latest.current;
        return now === sheetKey ? nodes.map(node => node.id) : [];
      };
      const select = (box: Box | null) => {
        const ids = there();
        const taken = ids.filter(id => {
          const rect = box && !before.includes(id) && engine.getNodeRect(id);
          return rect && touches(box, rect);
        });
        const next = [...before.filter(id => ids.includes(id)), ...taken];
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
          if (drawing) select(null);
          return true;
        },
      });
      return true;
    },
    [engine, frame, latest, startSession, setBusy]
  );
}

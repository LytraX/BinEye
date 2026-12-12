/**
 * The corner handle of a resizable node (UI.md, "The corner resize"): the Tree, Hex,
 * Text, Entropy and Check views, the Input node and the Template node share it.
 * - **The content follows the drag:** the size is the node's own state while the button is down,
 *   set at most once per animation frame, so only that node re-renders and lays out at the new
 *   size. The canvas's ResizeObserver moves the ports and wires with the frame.
 * - **The sheet hears of it once,** on release: one `resizeNode`, so the document is marked
 *   changed once and undo has one step. A press with no move writes nothing.
 * - **Reads wait for the size to settle** (`useSettled`): a view whose reads depend on its size
 *   (the Hex view's windows) asks for them on release, or after a short pause in the drag, and
 *   meanwhile lays out what it already holds.
 */
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

export interface NodeSize {
  width: number;
  height: number;
}

export interface CornerResize {
  /** The size to lay out: the drag's while the button is down, else the node's */
  width: number;
  height: number;
  /** A drag is under way */
  resizing: boolean;
  /** The handle's onMouseDown */
  onResizeDown: (e: React.MouseEvent) => void;
}

/** How long the size stays still in a drag before the reads it needs are asked (ms) */
export const SETTLE_MS = 180;

/**
 * The node's size and its corner handle. `size`: the node's, as saved; `min`: the least the drag
 * gives (the sheet clamps the same). `write` stands in for the sheet's `resizeNode` (tests).
 * `maxHeight`: the most the node can show (a field held short by a node below it): the drag starts
 * from the height shown, not a saved one past it, and never goes beyond it, so what's released is
 * what was shown
 */
export function useCornerResize(
  nodeId: string,
  size: NodeSize,
  min: NodeSize,
  write: (id: string, width: number, height: number) => void = (id, w, h) =>
    useSheetStore.getState().resizeNode(id, w, h),
  maxHeight = Infinity
): CornerResize {
  const [live, setLive] = useState<NodeSize | null>(null);
  // The drag's listeners, removed on release and when the node goes mid-drag
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const latest = useRef({ size, min, write, maxHeight });
  latest.current = { size, min, write, maxHeight };

  const onResizeDown = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      stop.current?.();
      const { size: saved, min: least } = latest.current;
      // The most the drag gives: the height shown at most, never under the least
      const most = Math.max(least.height, latest.current.maxHeight);
      const from = {
        width: Math.max(saved.width, least.width),
        height: Math.min(most, Math.max(saved.height, least.height)),
      };
      // The canvas's zoom: the pointer moves in screen px, the node is sized in its own
      const shell = (e.currentTarget as HTMLElement).closest<HTMLElement>(
        '[data-node-canvas-node]'
      );
      const zoom = shell ? shell.getBoundingClientRect().width / shell.offsetWidth || 1 : 1;
      const start = { x: e.clientX, y: e.clientY };
      let next: NodeSize = { width: from.width, height: from.height };
      let frame = 0;
      setLive(next);
      const move = (ev: MouseEvent) => {
        if ((ev.buttons & 1) === 0) return end();
        next = {
          width: Math.max(least.width, from.width + (ev.clientX - start.x) / zoom),
          height: Math.min(
            most,
            Math.max(least.height, from.height + (ev.clientY - start.y) / zoom)
          ),
        };
        if (!frame) {
          frame = requestAnimationFrame(() => {
            frame = 0;
            setLive(next);
          });
        }
      };
      const detach = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', end);
        window.removeEventListener('blur', end);
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        stop.current = null;
      };
      function end() {
        detach();
        // One render: the local size goes as the sheet's arrives (both batched)
        setLive(null);
        const w = Math.round(next.width);
        const h = Math.round(next.height);
        const heightMoved = h !== Math.round(from.height);
        // A drag that changed only the width keeps the saved height: held short by a node below,
        // the height shown isn't the node's, and the node grows back to it when the room returns
        if (w !== Math.round(from.width) || heightMoved)
          latest.current.write(nodeId, w, heightMoved ? h : Math.round(saved.height));
      }
      stop.current = detach;
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', end);
      window.addEventListener('blur', end);
    },
    [nodeId]
  );

  // A saved size under the least (a document from before a node's least grew) is
  // laid out at the least; the document isn't written until the node is resized
  return {
    width: live?.width ?? Math.max(size.width, min.width),
    height: live?.height ?? Math.max(size.height, min.height),
    resizing: live !== null,
    onResizeDown,
  };
}

/**
 * A value that follows `value`, except while `moving`: then it keeps the last one that stayed
 * still for `pauseMs` (a drag's pause), and catches up at once when the move ends. What a view
 * asks the engine for is keyed by it, so a drag never asks per frame
 */
export function useSettled<T>(value: T, moving: boolean, pauseMs = SETTLE_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (!moving) {
      setSettled(value);
      return;
    }
    const id = setTimeout(() => setSettled(value), pauseMs);
    return () => clearTimeout(id);
  }, [value, moving, pauseMs]);
  return moving ? settled : value;
}

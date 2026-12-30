/**
 * The corner handle of a resizable node (UI.md, "The corner resize"): the Tree, Hex,
 * Text, Entropy and Check views, the Input node and the Template node share it.
 * - **The content follows the drag:** the size is the node's own state while the button is down,
 *   set at most once per animation frame, so only that node re-renders and lays out at the new
 *   size. The canvas's ResizeObserver moves the ports and wires with the frame.
 * - **The sheet hears of it once,** on release: one `resizeNode`, so the document is marked
 *   changed once and undo has one step. A press with no move writes nothing, a hand's tremor
 *   included, and a drag of the width alone leaves the height out.
 * - **An automatic height** (an Input's or a List's, until it is dragged) follows the content
 *   until the drag moves it; a double click on the corner makes a dragged one automatic again.
 * - **Reads wait for the size to settle** (`useSettled`): a view whose reads depend on its size
 *   (the Hex view's windows) asks for them on release, or after a short pause in the drag, and
 *   meanwhile lays out what it already holds.
 */
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { coverForDrag } from '@ui/drag-cover';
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
  /** The height is the one of a drag, no longer the content's */
  heightDragged: boolean;
  /** The handle's onMouseDown */
  onResizeDown: (e: React.MouseEvent) => void;
  /** The handle's onDoubleClick, for a node whose height can be automatic */
  onResizeReset: () => void;
}

/** How long the size stays still in a drag before the reads it needs are asked (ms) */
export const SETTLE_MS = 180;

/** Screen px the pointer moves before a press is a drag: a double click's presses are none */
const DRAG_START = 3;

/**
 * Screen px up or down that change a height the drag would take from the content, or from a node
 * that has more than it can show: a hand moving sideways drifts, the more the further it goes
 */
const heightPull = (sideways: number) => Math.min(12, Math.max(4, Math.abs(sideways) / 10));

/**
 * The node's size and its corner handle. `size`: the node's, as saved; `min`: the least the drag
 * gives (the sheet clamps the same). `write` stands in for the sheet's `resizeNode` (tests).
 * `maxHeight`: the most the node can show (a field held short by a node below it): the drag starts
 * from the height shown, not a saved one past it, and never goes beyond it, so what's released is
 * what was shown. `grown`: given while the height is automatic, the height the content has on the
 * screen, where a drag then starts; without one, it starts from the node's
 */
export function useCornerResize(
  nodeId: string,
  size: NodeSize,
  min: NodeSize,
  write: (id: string, width: number, height?: number) => void = (id, w, h) =>
    useSheetStore.getState().resizeNode(id, w, h),
  maxHeight = Infinity,
  grown?: () => number
): CornerResize {
  const [live, setLive] = useState<(NodeSize & { heightMoved: boolean }) | null>(null);
  // The drag's listeners, removed on release and when the node goes mid-drag
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const latest = useRef({ size, min, write, maxHeight, grown });
  latest.current = { size, min, write, maxHeight, grown };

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
        height: Math.min(most, Math.max(latest.current.grown?.() ?? saved.height, least.height)),
      };
      // The canvas's zoom: the pointer moves in screen px, the node is sized in its own
      const shell = (e.currentTarget as HTMLElement).closest<HTMLElement>(
        '[data-node-canvas-node]'
      );
      const zoom = shell ? shell.getBoundingClientRect().width / shell.offsetWidth || 1 : 1;
      const start = { x: e.clientX, y: e.clientY };
      let next = { ...from, heightMoved: false };
      let dragging = false;
      let pulled = !latest.current.grown && saved.height <= most;
      let frame = 0;
      const handle = e.currentTarget;
      let uncover: (() => void) | undefined;
      setLive(next);
      const move = (ev: MouseEvent) => {
        if ((ev.buttons & 1) === 0) return end();
        const dx = ev.clientX - start.x;
        const dy = ev.clientY - start.y;
        dragging ||= Math.hypot(dx, dy) >= DRAG_START;
        if (!dragging) return;
        uncover ??= coverForDrag(handle, 'nwse-resize');
        pulled ||= Math.abs(dy) >= heightPull(dx);
        const height = pulled
          ? Math.min(most, Math.max(least.height, from.height + dy / zoom))
          : from.height;
        next = {
          width: Math.max(least.width, from.width + dx / zoom),
          height,
          heightMoved: Math.round(height) !== Math.round(from.height),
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
        uncover?.();
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        stop.current = null;
      };
      function end() {
        detach();
        // One render: the local size goes as the sheet's arrives (both batched)
        setLive(null);
        const w = Math.round(next.width);
        // A drag that changed only the width says nothing of the height: held short by a node
        // below, or grown with its content, the height shown isn't the node's
        if (next.heightMoved) latest.current.write(nodeId, w, Math.round(next.height));
        else if (w !== Math.round(from.width)) latest.current.write(nodeId, w);
      }
      stop.current = detach;
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', end);
      window.addEventListener('blur', end);
    },
    [nodeId]
  );

  const onResizeReset = useCallback(() => {
    if (!latest.current.grown) useSheetStore.getState().resizeNode(nodeId, undefined, null);
  }, [nodeId]);

  const heightDragged = live?.heightMoved ?? false;
  const liveHeight = grown && !heightDragged ? undefined : live?.height;
  // A saved size under the least (a document from before a node's least grew) is
  // laid out at the least; the document isn't written until the node is resized. The height has to
  // be in whole pixels: an Input takes the room below it from heights measured on the page, which
  // are whole (`offsetHeight`), and a fraction here would have it change that room without end
  return {
    width: live?.width ?? Math.max(size.width, min.width),
    height: Math.round(liveHeight ?? Math.max(size.height, min.height)),
    resizing: live !== null,
    heightDragged,
    onResizeDown,
    onResizeReset,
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

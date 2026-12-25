/**
 * A press followed until its release: the canvas's gestures (a drag of nodes, a pan, a wire, the
 * selection box) and a drag of a tab
 */
import type React from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';

/** A press that can be a click or a drag is a drag once it moved further than this, in CSS px */
const DRAG_THRESHOLD = 4;

type Client = Pick<MouseEvent, 'clientX' | 'clientY'>;

export const isDragFrom = (start: Client, now: Client): boolean =>
  Math.hypot(now.clientX - start.clientX, now.clientY - start.clientY) > DRAG_THRESHOLD;

/** What a session does with the pointer */
export interface PointerSession {
  onMove: (e: MouseEvent) => void;
  /** The release, or what took its place */
  onEnd: (event: Event) => void;
  /** Escape: true when the gesture is given up, and no `onEnd` comes */
  onEscape?: () => boolean;
}

/**
 * Track the pointer on `win` until the primary button is released; returns a function that
 * cancels tracking. Also ends when the release can't be seen directly (a native drag took over, or
 * the window lost focus), so a session can never stay stuck. `onOver` is called at every end.
 */
export function trackPointer(
  session: PointerSession,
  onOver: () => void,
  win: Window = window
): () => void {
  const end = (event: Event) => {
    cancel();
    session.onEnd(event);
  };
  const handleMove = (e: MouseEvent) => {
    if ((e.buttons & 1) === 0) {
      end(e);
      return;
    }
    session.onMove(e);
  };
  const handleKey = (e: KeyboardEvent) => {
    if (!isShortcut(e, 'selection.clear') || !session.onEscape?.()) return;
    // The sheet's own Escape would clear the selection, or leave the chain that is open
    e.preventDefault();
    e.stopPropagation();
    cancel();
  };
  const cancel = () => {
    win.removeEventListener('mousemove', handleMove);
    win.removeEventListener('mouseup', end);
    win.removeEventListener('dragstart', end);
    win.removeEventListener('blur', end);
    win.removeEventListener('keydown', handleKey, true);
    onOver();
  };
  win.addEventListener('mousemove', handleMove);
  win.addEventListener('mouseup', end);
  win.addEventListener('dragstart', end);
  win.addEventListener('blur', end);
  win.addEventListener('keydown', handleKey, true);
  return cancel;
}

/**
 * Prevent text selection / native drag on a mouse down that starts a pan or drag (a native drag
 * swallows the mouse up). Preventing it also stops focus moving, so blur explicitly instead.
 */
export function preventSelectionStart(e: React.MouseEvent) {
  e.preventDefault();
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
}

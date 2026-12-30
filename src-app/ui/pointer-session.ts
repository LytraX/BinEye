/**
 * A press followed until its release: the canvas's gestures (a drag of nodes, a pan, a wire, the
 * selection box) and a drag of a tab
 */
import type React from 'react';
import type { Point } from '@shared/domain/geometry';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { dragCover } from './drag-cover';

/** A press that can be a click or a drag is a drag once it moved further than this, in CSS px */
const DRAG_THRESHOLD = 4;

type Client = Pick<MouseEvent, 'clientX' | 'clientY'>;

export const isDragFrom = (start: Client, now: Client): boolean =>
  Math.hypot(now.clientX - start.clientX, now.clientY - start.clientY) > DRAG_THRESHOLD;

/** Whether an element is drawn at a point of its window */
export function isIn({ x, y }: Point, el: Element | null | undefined): boolean {
  const box = el?.getBoundingClientRect();
  return !!box && x >= box.left && x < box.right && y >= box.top && y < box.bottom;
}

/**
 * From a drag's first move on, its cursor is a cover's over the whole page: WebKit keeps the cursor of
 * the press for an element that gets another one meanwhile. The page gets no click of such a drag. The
 * cover is gone before `onEnd`
 */
export interface DragCursor {
  /** Where the press was */
  from: Client;
  /** A function is asked after each `onMove` */
  is: string | (() => string);
  /** What hears the wheel meanwhile; absent: nothing does */
  host?: Element | null;
}

/** What a session does with the pointer */
export interface PointerSession {
  onMove: (e: MouseEvent) => void;
  /** The release, or what took its place */
  onEnd: (event: Event) => void;
  /** Escape: true when the gesture is given up, and no `onEnd` comes */
  onEscape?: () => boolean;
  /** The drag's cursor, whatever is under the pointer */
  cursor?: DragCursor;
  /** The button pressed, when it can be another than the primary one */
  button?: number;
}

/** A button's bit in `MouseEvent.buttons` */
const heldBit = (button = 0) => [1, 4, 2][button] ?? 1;

/**
 * Track the pointer on `win` until the button is released; returns a function that
 * cancels tracking. Also ends when the release can't be seen directly (a native drag took over, or
 * the window lost focus), so a session can never stay stuck. `onOver` is called at every end.
 */
export function trackPointer(
  session: PointerSession,
  onOver: () => void,
  win: Window = window
): () => void {
  const { cursor } = session;
  let cover: HTMLElement | undefined;
  const end = (event: Event) => {
    cancel();
    session.onEnd(event);
  };
  const handleMove = (e: MouseEvent) => {
    if ((e.buttons & heldBit(session.button)) === 0) {
      end(e);
      return;
    }
    if (cursor && isDragFrom(cursor.from, e))
      cover ??= dragCover(win.document.body, '', cursor.host ?? undefined);
    session.onMove(e);
    if (cover && cursor)
      cover.style.cursor = typeof cursor.is === 'string' ? cursor.is : cursor.is();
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
    cover?.remove();
    onOver();
  };
  win.addEventListener('mousemove', handleMove);
  win.addEventListener('mouseup', end);
  win.addEventListener('dragstart', end);
  win.addEventListener('blur', end);
  win.addEventListener('keydown', handleKey, true);
  return cancel;
}

/** The mouse's click that ends a drag isn't one on what is under it: the next press ends this */
export function ignoreClick(win: Window): void {
  const stop = (e: MouseEvent) => {
    // One of the keys
    if (e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const over = () => {
    win.removeEventListener('click', stop, true);
    win.removeEventListener('mousedown', over, true);
  };
  win.addEventListener('click', stop, true);
  win.addEventListener('mousedown', over, true);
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

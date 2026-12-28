/**
 * The selection of a sheet's nodes, for every tool on the node canvas: what a press does to it and
 * what the store keeps. The tool's store holds the ids; they are never saved, nor an edit.
 */
import type React from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { isVSCode } from '@utils/system';
import { isField, isTyping } from '@utils/typing-target';
import { onEmptyCanvas } from './empty-canvas';
import {
  CANVAS,
  CANVAS_FRAME,
  CANVAS_NODE,
  CANVAS_NOTICE,
  onGrip,
  SELECTION_BAR,
} from './node-surface';

/** A Reroute's direction handle */
const KNOB = '[data-junction-knob]';

/** What the selection needs of a tool's store */
export interface SelectionStore {
  selected: readonly string[];
  spacePressed: boolean;
  /** `add`: the node joins the selection or leaves it */
  select(id: string, add: boolean): void;
  /** A frame, alone */
  selectFrame(id: string): void;
  clearSelection(): void;
}

/** The selection for the canvas's own gestures; a stable object */
export interface CanvasSelection {
  /** The outline's of a selected node, and the box's */
  color: string;
  selected(): readonly string[];
  /** Called as the box grows, each time what it touches changes */
  set(ids: string[]): void;
  /** The box is released: for what follows the selection, and not every change on the way */
  settled?(): void;
}

/**
 * A tool's event of the selections the user makes, for what follows them (the monitor sidebar). The
 * tool's store calls `settled` at a click, and its canvas at a box's release; an undo's, a load's or
 * an edit's selection says nothing
 */
export function createSelectionEvent(selected: () => readonly string[]) {
  const listeners = new Set<(selected: readonly string[]) => void>();
  return {
    /** Returns what stops it */
    onSelect: (listener: (selected: readonly string[]) => void): (() => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    settled: (): void => {
      for (const listener of listeners) listener(selected());
    },
  };
}

/** The selection after a click on a node; the same array when it changes nothing */
export function selectionWith(selected: string[], id: string, add: boolean): string[] {
  if (add) return selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id];
  return selected.length === 1 && selected[0] === id ? selected : [id];
}

/** The selection without the nodes that are gone; the same array when none is */
export function selectionLeft(selected: string[], isLeft: (id: string) => boolean): string[] {
  return selected.every(isLeft) ? selected : selected.filter(isLeft);
}

/**
 * The order of a sheet's nodes, back to front, with `ids` brought to the front as they are among
 * themselves; the same array when they are there
 */
export function broughtToFront(order: string[], ids: readonly string[]): string[] {
  const front = order.filter(id => ids.includes(id));
  if (front.every((id, i) => id === order[order.length - front.length + i])) return order;
  return [...order.filter(id => !ids.includes(id)), ...front];
}

/** The nodes a change took in, took away and edited itself, not those whose wires alone changed */
export interface NodesChanged {
  added: readonly string[];
  removed: readonly string[];
  edited: readonly string[];
}

/**
 * What an undo and a redo of a change select: the nodes that come back and those it edits. None
 * when it only takes nodes away, or changes wires: a Delete pressed next must not take a neighbour
 */
export function selectionAfterStep({ added, removed, edited }: NodesChanged): {
  undo: string[];
  redo: string[];
} {
  const back = (come: readonly string[], go: readonly string[]) =>
    go.length > 0 && come.length === 0 ? [] : [...come, ...edited];
  return { undo: back(removed, added), redo: back(added, removed) };
}

/** The node selected alone, if one is */
export function onlySelected<N extends { id: string }>(
  selected: readonly string[],
  nodes: readonly N[]
): N | undefined {
  return selected.length === 1 ? nodes.find(node => node.id === selected[0]) : undefined;
}

/**
 * What a press on a selected node's grip left to its release, as it can begin a drag of all of them:
 * the node selected alone, or taken out with Shift or Ctrl
 */
let waiting: (() => void) | null = null;

/** What the last press cleared, on the empty canvas: a box that starts there and is given up needs it */
let cleared: readonly string[] = [];

export const clearedByPress = (): readonly string[] => cleared;

/** The node the last press selected, which it wasn't in the selection before */
let brought: string | null = null;

/**
 * Whether the last press selected this node: a view with parts of its own to select leaves them until
 * the next one
 */
export const selectedByPress = (nodeId: string): boolean => brought === nodeId;

export const pressWaits = (): boolean => waiting !== null;

/** The press was a click: it does now what it left to its release */
export function clickPressed(): void {
  waiting?.();
  waiting = null;
}

/**
 * Whether a press on a node can begin a drag of several. The node comes to the front with the others
 * then, at the drag, or alone at the release: at the press it would change their order
 */
export function pressesSeveral(
  { button, target }: Pick<React.MouseEvent, 'button' | 'target'>,
  nodeId: string,
  selected: readonly string[]
): boolean {
  return button === 0 && selected.length > 1 && selected.includes(nodeId) && onGrip(target);
}

/**
 * The selection, from every press on the sheet, seen on its way down (`onPointerDownCapture`): a
 * header's drag stops the mouse's event, and a control that cancels the pointer's (a strip of bits)
 * leaves no mouse event at all. A click on a node selects it, Shift or Ctrl (Cmd) adds it or
 * takes it away, at the release when the press can begin a drag of the selection; a right-click keeps
 * a selection the node is in, so its menu acts on the selection; a press on a frame's title or edge
 * selects the frame alone; a click on the empty canvas clears, but one with Shift, whose box adds to
 * the selection. A pan with Space changes nothing
 */
export function selectOnPress(e: React.PointerEvent<HTMLElement>, store: SelectionStore): void {
  const target = e.target;
  waiting = null;
  brought = null;
  // From a portal (a node's menu or popover), or off the canvas (the view bar): not a click here
  if (!(target instanceof Element) || !e.currentTarget.contains(target)) return;
  if (!target.closest(CANVAS) || target.closest(`${SELECTION_BAR}, ${CANVAS_NOTICE}`)) return;
  if (store.spacePressed) return;
  const nodeId = target.closest(CANVAS_NODE)?.getAttribute('data-node-canvas-node');
  if (!nodeId) {
    const frameId = target.closest(CANVAS_FRAME)?.getAttribute('data-node-canvas-frame');
    if (frameId) {
      if (e.button === 0 || e.button === 2) store.selectFrame(frameId);
      return;
    }
    if (e.button === 0 && !(isShortcut(e, 'selection.box') && onEmptyCanvas(target))) {
      cleared = store.selected;
      store.clearSelection();
    }
    return;
  }
  if (e.button === 2) {
    if (!store.selected.includes(nodeId)) store.select(nodeId, false);
  } else if (e.button === 0) {
    // Shift is the field's (it extends the text's selection) and the knob's (it turns in fine steps):
    // the node stays in the selection it's in
    const onKnob = target.closest(KNOB) !== null;
    if ((isField(target) || onKnob) && store.selected.includes(nodeId)) return;
    const add = !onKnob && isShortcut(e, 'selection.add');
    const { selected } = store;
    if (!selected.includes(nodeId)) brought = nodeId;
    if (selected.includes(nodeId) && (add || selected.length > 1) && onGrip(target))
      waiting = () => store.select(nodeId, add);
    else store.select(nodeId, add);
  }
}

/**
 * In VS Code, a press on the sheet gives the page the focus when it hasn't it: the canvas's own
 * presses cancel the browser's focus move (no text selection while dragging), and the host's keys
 * for the page (Ctrl+G) go to the editor that has the focus. For the same reason a press on the
 * canvas lets go of a focus held in a side panel or on a control beside the canvas (a sheet's
 * tab): the keys pressed next are the sheet's, and Delete acts on the sheet, not on the tab
 */
export function takeFocus(target: EventTarget): void {
  if (isVSCode && !document.hasFocus()) window.focus();
  const canvas = target instanceof Element && target.closest(CANVAS);
  const held = document.activeElement;
  if (!canvas || !(held instanceof HTMLElement) || canvas.contains(held)) return;
  if (held.closest('[data-side-panel]') || (held.closest('main') && !isTyping(held))) held.blur();
}

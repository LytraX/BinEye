/**
 * The selection of a sheet's nodes, for every tool on the node canvas: what a press does to it and
 * what the store keeps. The tool's store holds the ids; they are never saved, nor an edit.
 */
import type React from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { isVSCode } from '@utils/system';
import { isTyping } from '@utils/typing-target';

export const CANVAS = '[data-node-canvas-container]';
export const CANVAS_NODE = '[data-node-canvas-node]';
/** A Reroute's direction handle */
const KNOB = '[data-junction-knob]';

/** What the selection needs of a tool's store */
export interface SelectionStore {
  selected: readonly string[];
  spacePressed: boolean;
  /** `add`: the node joins the selection or leaves it */
  select(id: string, add: boolean): void;
  clearSelection(): void;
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
 * The selection, from every press on the sheet, seen on its way down (`onPointerDownCapture`): a
 * header's drag stops the mouse's event, and a control that cancels the pointer's (a strip of bits)
 * leaves no mouse event at all. A click on a node selects it, Shift or Ctrl (Cmd) adds it or
 * takes it away; a right-click keeps a selection the node is in, so its menu acts on the
 * selection; a click on the empty canvas clears. A pan with Space changes nothing
 */
export function selectOnPress(e: React.PointerEvent<HTMLElement>, store: SelectionStore): void {
  const target = e.target;
  // From a portal (a node's menu or popover), or off the canvas (the view bar): not a click here
  if (!(target instanceof Element) || !e.currentTarget.contains(target)) return;
  if (!target.closest(CANVAS)) return;
  if (store.spacePressed) return;
  const nodeId = target.closest(CANVAS_NODE)?.getAttribute('data-node-canvas-node');
  if (!nodeId) {
    if (e.button === 0) store.clearSelection();
    return;
  }
  if (e.button === 2) {
    if (!store.selected.includes(nodeId)) store.select(nodeId, false);
  } else if (e.button === 0) {
    // Shift is the field's (it extends the text's selection) and the knob's (it turns in fine steps):
    // the node stays in the selection it's in
    const onKnob = target.closest(KNOB) !== null;
    if ((isTyping(target) || onKnob) && store.selected.includes(nodeId)) return;
    store.select(nodeId, !onKnob && isShortcut(e, 'selection.add'));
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

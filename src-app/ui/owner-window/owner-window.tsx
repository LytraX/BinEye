/**
 * The window a piece of UI is drawn in (UI.md, "Drawn in another window"). The app's React can
 * draw part of the page into a second, same-origin window through a portal (`WindowPortal`): the
 * code drawn there listens, measures and mounts its poppers in that window, not the global one.
 * - **`useOwnerWindow()`:** the window set at the nearest portal's root; the global `window`
 *   outside any.
 * - **`ownerWindowOf(el)`:** the same for code that has an element: its document's window.
 * - **Elements of another window** are instances of that window's classes, not the global ones:
 *   `isElement`, `isHTMLElement` and `isNode` answer for an element of any window.
 * - **The open windows:** each drawn-into window is listed while it's open, so code that serves
 *   every window (which input was last, the clipboard's focused document) can follow them all.
 */
import { createContext, useContext, type ReactNode } from 'react';

/** A window, with its own constructors (its observers, its element classes) */
export type OwnerWindow = Window & typeof globalThis;

const OwnerWindowContext = createContext<OwnerWindow | null>(null);

/** Sets the window the UI below it is drawn in */
export function OwnerWindowProvider({ value, children }: { value: Window; children: ReactNode }) {
  return (
    <OwnerWindowContext.Provider value={value as OwnerWindow}>
      {children}
    </OwnerWindowContext.Provider>
  );
}

/** The window this UI is drawn in: the portal's, or the global one outside any */
export function useOwnerWindow(): OwnerWindow {
  return useContext(OwnerWindowContext) ?? window;
}

/** The document this UI is drawn in */
export function useOwnerDocument(): Document {
  return useOwnerWindow().document;
}

/** The window an element (or a document) is in; the global one without either */
export function ownerWindowOf(el: Node | null | undefined): OwnerWindow {
  if (!el) return window;
  const doc = isDocument(el) ? el : el.ownerDocument;
  return (doc?.defaultView as OwnerWindow | null) ?? window;
}

/** The document an element is in; the global one without an element */
export function ownerDocumentOf(el: Node | null | undefined): Document {
  if (!el) return document;
  return isDocument(el) ? el : (el.ownerDocument ?? document);
}

function isDocument(x: Node): x is Document {
  return x.nodeType === 9;
}

/** The window of an event's target (a window, a document or an element); the global one else */
export function eventWindow(e: Event): OwnerWindow {
  const target = e.target as (Node & { window?: unknown }) | null;
  if (!target) return window;
  if (target.window === target) return target as unknown as OwnerWindow;
  return typeof target.nodeType === 'number' ? ownerWindowOf(target) : window;
}

function realmOf(x: unknown): OwnerWindow | null {
  if (!x || typeof x !== 'object') return null;
  const node = x as Partial<Node>;
  if (typeof node.nodeType !== 'number') return null;
  return ownerWindowOf(node as Node);
}

/** Whether `x` is a DOM node, of any window */
export function isNode(x: unknown): x is Node {
  const view = realmOf(x);
  return !!view && x instanceof view.Node;
}

/** Whether `x` is an element, of any window */
export function isElement(x: unknown): x is Element {
  const view = realmOf(x);
  return !!view && x instanceof view.Element;
}

/** Whether `x` is an HTML element, of any window */
export function isHTMLElement(x: unknown): x is HTMLElement {
  const view = realmOf(x);
  return !!view && x instanceof view.HTMLElement;
}

/** Whether `x` is a text area, of any window */
export function isTextAreaElement(x: unknown): x is HTMLTextAreaElement {
  const view = realmOf(x);
  return !!view && x instanceof view.HTMLTextAreaElement;
}

/** Whether `x` is an input, of any window */
export function isInputElement(x: unknown): x is HTMLInputElement {
  const view = realmOf(x);
  return !!view && x instanceof view.HTMLInputElement;
}

type Stop = (() => void) | undefined;
type Setup = (win: Window) => Stop;

/** The windows drawn into, besides the global one, each with how many portals draw into it */
const others = new Map<Window, number>();
/** Each `everyWindow` setup, with its clean-up per window */
const setups = new Map<Setup, Map<Window, Stop>>();

/**
 * Runs `setup` for the global window and for each window drawn into, now and as they open; its
 * returned clean-up runs when a window closes, or for all of them at the returned stop
 */
export function everyWindow(setup: Setup): () => void {
  const done = new Map<Window, Stop>();
  setups.set(setup, done);
  for (const win of [window, ...others.keys()]) done.set(win, setup(win));
  return () => {
    setups.delete(setup);
    for (const stop of done.values()) stop?.();
  };
}

/**
 * Lists a window while it's drawn into; the returned function takes one portal's listing away, and
 * the window goes with its last one
 */
export function addOwnerWindow(win: Window): () => void {
  if (win === window) return () => undefined;
  const portals = others.get(win) ?? 0;
  others.set(win, portals + 1);
  if (!portals) for (const [setup, done] of setups) done.set(win, setup(win));
  let listed = true;
  return () => {
    if (!listed) return;
    listed = false;
    const left = (others.get(win) ?? 1) - 1;
    if (left) {
      others.set(win, left);
      return;
    }
    others.delete(win);
    for (const done of setups.values()) {
      done.get(win)?.();
      done.delete(win);
    }
  };
}

/** The windows drawn into now, the global one first */
export function ownerWindows(): OwnerWindow[] {
  return [window, ...(others.keys() as Iterable<OwnerWindow>)];
}

/**
 * The window whose document has the focus (where the reader acts now): a drawn-into window while
 * it's focused, else the global one
 */
export function focusedWindow(): OwnerWindow {
  for (const win of others.keys()) {
    try {
      if (!win.closed && win.document.hasFocus()) return win as OwnerWindow;
    } catch {
      // A window that's gone
    }
  }
  return window;
}

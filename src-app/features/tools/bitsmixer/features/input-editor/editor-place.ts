/**
 * Where an Input or a List is edited while that isn't its node (UI.md, "Editing in the sidebar"):
 * the sidebar's panel or its window. The editor there says it's there, from its first paint to its
 * last, so a node gives up its typing only while an editor of it is on screen.
 */
import { useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';
import { isTextAreaElement } from '@ui/owner-window';

export type EditorPlace = 'panel' | 'window';

interface EditorPlaces {
  /** By node id, on the sheet shown */
  at: Readonly<Record<string, EditorPlace>>;
  /** The editor that takes the focus once it's there to take it, and the caret left in another one */
  focus: {
    node: string;
    place: EditorPlace | 'node';
    caret?: Caret;
    anew?: 'start' | 'end';
  } | null;
}

interface Caret {
  start: number;
  end: number;
  /** The text's, to know it's the same one */
  length: number;
}

type Area = () => HTMLElement | null | undefined;

/** The editors on screen, each its text area while it takes typing */
const editors = new Set<{ node: string; area: Area }>();

export const useEditorPlaces = create<EditorPlaces>(() => ({ at: {}, focus: null }));

/** Where the node is edited; undefined: in the node */
export const useEditorPlace = (node: string): EditorPlace | undefined =>
  useEditorPlaces(s => s.at[node]);

/** Says that the node is edited here, while the caller is drawn */
export function useEditorHere(node: string, place: EditorPlace): void {
  useLayoutEffect(() => {
    useEditorPlaces.setState(s => ({ at: { ...s.at, [node]: place } }));
    return () =>
      useEditorPlaces.setState(s => {
        // Moved to the other place meanwhile
        if (s.at[node] !== place) return s;
        const { [node]: _gone, ...at } = s.at;
        void _gone;
        return { at };
      });
  }, [node, place]);
}

export function askEditorFocus(node: string, place: EditorPlace | 'node'): void {
  let caret: Caret | undefined;
  for (const editor of editors) {
    const at = editor.node === node ? editor.area() : null;
    if (isTextAreaElement(at))
      caret = { start: at.selectionStart, end: at.selectionEnd, length: at.value.length };
  }
  useEditorPlaces.setState({ focus: { node, place, caret } });
}

/**
 * The focus was in this editor, made afresh over another value: it goes on in the new one, its caret
 * there. A value may be read first: the focus stays where the user has put it meanwhile
 */
export function keepEditorFocus(node: string, place: EditorPlace | 'node', anew: 'start' | 'end') {
  useEditorPlaces.setState({ focus: { node, place, anew } });
}

/** The focus, with the caret scrolled into the area's view: nothing around the area moves */
function focusInView(area: HTMLTextAreaElement): void {
  const around: [Element, number, number][] = [];
  for (let e = area.parentElement; e; e = e.parentElement)
    around.push([e, e.scrollLeft, e.scrollTop]);
  area.focus();
  for (const [e, left, top] of around) {
    if (e.scrollLeft !== left) e.scrollLeft = left;
    if (e.scrollTop !== top) e.scrollTop = top;
  }
}

/**
 * The focus asked for this editor, given to `area` as soon as it's there, the caret where it was in the
 * editor left, else at the text's end (`caretToEnd`, for an editor that draws its own). `area` gives null
 * when there's nothing to focus yet (a value still read), and is asked again at the next render
 */
export function useEditorFocus(
  node: string,
  place: EditorPlace | 'node',
  area: Area,
  caretToEnd?: () => void
): void {
  const latest = useRef(area);
  latest.current = area;
  useLayoutEffect(() => {
    const editor = { node, area: () => latest.current() };
    editors.add(editor);
    return () => void editors.delete(editor);
  }, [node]);
  const asked = useEditorPlaces(s => s.focus?.node === node && s.focus.place === place);
  useLayoutEffect(() => {
    const at = asked && area();
    if (!at) return;
    const { caret, anew } = useEditorPlaces.getState().focus ?? {};
    useEditorPlaces.setState({ focus: null });
    const { activeElement, body } = at.ownerDocument;
    if (anew && activeElement && activeElement !== body) return;
    if (isTextAreaElement(at)) {
      const { length } = at.value;
      const place = anew === 'start' ? 0 : length;
      const { start, end } = caret?.length === length ? caret : { start: place, end: place };
      at.setSelectionRange(start, end);
      focusInView(at);
    } else at.focus({ preventScroll: true });
    if (anew !== 'start') caretToEnd?.();
  });
}

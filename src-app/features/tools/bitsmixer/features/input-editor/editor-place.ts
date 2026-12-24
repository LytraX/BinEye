/**
 * Where an Input or a List is edited while that isn't its node (UI.md, "Editing in the sidebar"):
 * the sidebar's panel or its window. The editor there says it's there, from its first paint to its
 * last, so a node gives up its typing only while an editor of it is on screen.
 */
import { useLayoutEffect } from 'react';
import { create } from 'zustand';
import { isTextAreaElement } from '@ui/owner-window';

export type EditorPlace = 'panel' | 'window';

interface EditorPlaces {
  /** By node id, on the sheet shown */
  at: Readonly<Record<string, EditorPlace>>;
  /** The editor that takes the focus once it's there to take it */
  focus: { node: string; place: EditorPlace | 'node' } | null;
}

export const useEditorPlaces = create<EditorPlaces>(() => ({ at: {}, focus: null }));

/** Where the node is edited; undefined: in the node */
export const useEditorPlace = (node: string): EditorPlace | undefined =>
  useEditorPlaces(s => s.at[node]);

export const editorPlaceOf = (node: string): EditorPlace | undefined =>
  useEditorPlaces.getState().at[node];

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
  useEditorPlaces.setState({ focus: { node, place } });
}

/**
 * The focus asked for this editor, given to `area` as soon as it's there, the caret at the text's
 * end: null when there's nothing to focus yet (a value still read), asked again at the next render
 */
export function useEditorFocus(
  node: string,
  place: EditorPlace | 'node',
  area: () => HTMLElement | null | undefined
): void {
  const asked = useEditorPlaces(s => s.focus?.node === node && s.focus.place === place);
  useLayoutEffect(() => {
    const at = asked && area();
    if (!at) return;
    at.focus({ preventScroll: true });
    if (isTextAreaElement(at)) at.setSelectionRange(at.value.length, at.value.length);
    useEditorPlaces.setState({ focus: null });
  });
}

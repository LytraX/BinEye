/**
 * An editor's text area and its line ends' kinds (line-ends.ts): the selection each edit types
 * over, read at the browser's beforeinput, and the kinds after the edit from it, the caret and
 * the text before. Shared by the Input's Text mode and the Template node's editor.
 */
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { editLineEnds, type LineEnd, type Replaced } from './line-ends';

export function useLineEndsEdit(areaRef: React.RefObject<HTMLTextAreaElement | null>) {
  // The selection an edit is about to type over, and the text it was in
  const replaced = useRef<(Replaced & { text: string }) | null>(null);
  useEffect(() => {
    const a = areaRef.current;
    if (!a) return;
    const before = () => {
      replaced.current = { start: a.selectionStart, end: a.selectionEnd, text: a.value };
    };
    a.addEventListener('beforeinput', before);
    return () => a.removeEventListener('beforeinput', before);
  }, [areaRef]);

  /** The kinds after a change of the area from `before` (with these kinds); new ones `enter` */
  return useCallback(
    (
      before: string,
      ends: readonly LineEnd[],
      e: React.ChangeEvent<HTMLTextAreaElement>,
      enter: LineEnd
    ): LineEnd[] => {
      const sel = replaced.current?.text === before ? replaced.current : undefined;
      replaced.current = null;
      return editLineEnds(before, ends, e.target.value, enter, e.target.selectionEnd, sel);
    },
    []
  );
}

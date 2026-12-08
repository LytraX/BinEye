/**
 * An editor's text area and its line ends' kinds (line-ends.ts): the selection each edit types
 * over, read at the browser's beforeinput, and the kinds after the edit from it, the caret and
 * the text before. Shared by the Input's Text mode, the Template node's editor and the Report's.
 *
 * The area's own undo and redo (Ctrl+Z and Ctrl+Y in the field) give back a text the area held
 * before, so they give back its kinds too: the states the field went through are kept in order,
 * and an undo takes the nearest earlier one with that text, a redo the nearest later one. A text
 * copied or cut from the field keeps its kinds when it is pasted back whole. A change from
 * elsewhere (new bytes, Convert, the sheet's undo) starts the states again.
 */
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { editLineEnds, stretchOf, type LineEnd, type Replaced, type SplitText } from './line-ends';

/** The states kept for the field's own undo: about as many steps as a browser keeps */
const STATES = 100;

function sameEnds(a: readonly LineEnd[], b: readonly LineEnd[]) {
  return a.length === b.length && a.every((e, i) => e === b[i]);
}

export function useLineEndsEdit(
  areaRef: React.RefObject<HTMLTextAreaElement | null>,
  text: string,
  ends: readonly LineEnd[]
) {
  // The selection an edit is about to type over, the text it was in, and the kind of edit
  const replaced = useRef<(Replaced & { text: string; type: string }) | null>(null);
  // The states the area went through, oldest first, and the one it is at
  const states = useRef<SplitText[]>([]);
  const at = useRef(-1);
  // The text last copied or cut from the area, with its kinds
  const clip = useRef<SplitText | null>(null);
  const latest = useRef<SplitText>({ text, ends: [...ends] });
  latest.current = { text, ends: [...ends] };

  useEffect(() => {
    const current = states.current[at.current];
    if (current && current.text === text && sameEnds(current.ends, ends)) return;
    states.current = [{ text, ends: [...ends] }];
    at.current = 0;
  }, [text, ends]);

  useEffect(() => {
    const a = areaRef.current;
    if (!a) return;
    const before = (e: Event) => {
      replaced.current = {
        start: a.selectionStart,
        end: a.selectionEnd,
        text: a.value,
        type: (e as InputEvent).inputType ?? '',
      };
    };
    const copied = () => {
      const { text, ends } = latest.current;
      if (a.value !== text || a.selectionStart === a.selectionEnd) return;
      clip.current = stretchOf(text, ends, a.selectionStart, a.selectionEnd);
    };
    a.addEventListener('beforeinput', before);
    a.addEventListener('copy', copied);
    a.addEventListener('cut', copied);
    return () => {
      a.removeEventListener('beforeinput', before);
      a.removeEventListener('copy', copied);
      a.removeEventListener('cut', copied);
    };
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
      const after = e.target.value;
      const list = states.current;
      // The field's own undo or redo: the state it goes back (or on) to, when it was kept
      if (sel?.type === 'historyUndo' || sel?.type === 'historyRedo') {
        const step = sel.type === 'historyUndo' ? -1 : 1;
        for (let i = at.current + step; i >= 0 && i < list.length; i += step) {
          if (list[i].text !== after) continue;
          at.current = i;
          return [...list[i].ends];
        }
      }
      const pasted = sel?.type === 'insertFromPaste' || sel?.type === 'insertFromDrop';
      const next = editLineEnds(
        before,
        ends,
        after,
        enter,
        e.target.selectionEnd,
        sel,
        pasted ? (clip.current ?? undefined) : undefined
      );
      list.splice(at.current + 1);
      list.push({ text: after, ends: next });
      if (list.length > STATES) list.splice(0, list.length - STATES);
      at.current = list.length - 1;
      return next;
    },
    []
  );
}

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
 *
 * A state keeps no copy of its text: only its length and a hash of it, which is all an undo needs
 * to tell which state the browser went back to, and its kinds as runs (a text of one kind is one
 * run). The states kept are bounded by their size, the oldest dropped first.
 */
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import {
  editLineEnds,
  LINE_ENDS,
  stretchOf,
  type LineEnd,
  type Replaced,
  type SplitText,
} from './line-ends';

/** A text as a state keeps it: its length, a hash of it, its kinds as runs */
export interface KeptState {
  length: number;
  hash: number;
  runs: number[];
}

/** What the kept states may hold together, in numbers (a state is its runs and 3 more) */
export const KEPT_SIZE = 1 << 18;

/** A 53-bit hash of a text: two 32-bit ones (FNV-1a, and a multiply-xorshift) side by side */
export function textHash(text: string): number {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (a >>> 0) * 0x200000 + (b >>> 11);
}

/** Kinds as runs: a kind's place in LINE_ENDS, then how many line ends in a row are of it */
export function endRuns(ends: readonly LineEnd[]): number[] {
  const runs: number[] = [];
  for (const e of ends) {
    const kind = LINE_ENDS.indexOf(e);
    if (runs.length && runs[runs.length - 2] === kind) runs[runs.length - 1]++;
    else runs.push(kind, 1);
  }
  return runs;
}

export function keptEnds(state: KeptState): LineEnd[] {
  const ends: LineEnd[] = [];
  for (let i = 0; i < state.runs.length; i += 2) {
    for (let k = 0; k < state.runs[i + 1]; k++) ends.push(LINE_ENDS[state.runs[i]]);
  }
  return ends;
}

const sizeOf = (s: KeptState) => s.runs.length + 3;

export function useLineEndsEdit(
  areaRef: React.RefObject<HTMLTextAreaElement | null>,
  text: string,
  ends: readonly LineEnd[]
) {
  // The selection an edit is about to type over, the text it was in, and the kind of edit
  const replaced = useRef<(Replaced & { text: string; type: string }) | null>(null);
  // The states the area went through, oldest first, the one it is at, and their size together
  const states = useRef<KeptState[]>([]);
  const at = useRef(-1);
  const size = useRef(0);
  // The text and kinds of the last edit's state, as the editor gets them back
  const made = useRef<{ text: string; ends: readonly LineEnd[] } | null>(null);
  // The text last copied or cut from the area, with its kinds
  const clip = useRef<SplitText | null>(null);
  const latest = useRef<{ text: string; ends: readonly LineEnd[] }>({ text, ends });
  latest.current = { text, ends };

  useEffect(() => {
    const m = made.current;
    if (
      m &&
      m.text === text &&
      m.ends.length === ends.length &&
      m.ends.every((e, i) => e === ends[i])
    ) {
      return;
    }
    made.current = null;
    const first = { length: text.length, hash: textHash(text), runs: endRuns(ends) };
    states.current = [first];
    at.current = 0;
    size.current = sizeOf(first);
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
      const hash = textHash(after);
      // The field's own undo or redo: the state it goes back (or on) to, when it was kept
      if (sel?.type === 'historyUndo' || sel?.type === 'historyRedo') {
        const step = sel.type === 'historyUndo' ? -1 : 1;
        for (let i = at.current + step; i >= 0 && i < list.length; i += step) {
          if (list[i].length !== after.length || list[i].hash !== hash) continue;
          at.current = i;
          const back = keptEnds(list[i]);
          made.current = { text: after, ends: back };
          return back;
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
      // A normal edit drops the states after this one, as the browser drops its redo
      for (const s of list.splice(at.current + 1)) size.current -= sizeOf(s);
      const state: KeptState = { length: after.length, hash, runs: endRuns(next) };
      list.push(state);
      size.current += sizeOf(state);
      let drop = 0;
      while (size.current > KEPT_SIZE && drop < list.length - 1)
        size.current -= sizeOf(list[drop++]);
      if (drop) list.splice(0, drop);
      at.current = list.length - 1;
      made.current = { text: after, ends: next };
      return next;
    },
    []
  );
}

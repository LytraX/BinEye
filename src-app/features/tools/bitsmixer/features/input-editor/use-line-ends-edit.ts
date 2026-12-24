/**
 * An editor's text area and its line ends' kinds (line-ends.ts): the selection each edit types
 * over, read at the browser's beforeinput, and the kinds after the edit from it, the caret and
 * the text before. Shared by the Input's Text mode, a list's lines, the Template node's editor and the Report's.
 *
 * The field's own undo and redo are the editor's, not the browser's. The area isn't written on
 * every key (text-area.tsx), so the browser would join a run of typing into one undo step, cut
 * where it chooses, and give back a text without its kinds. Here each edit is one step: the
 * stretch of text it changed and the kinds it changed, nothing of the rest. Ctrl+Z, Ctrl+Y and
 * Ctrl+Shift+Z (Cmd on a Mac) and the context menu's Undo are taken from the browser and put a
 * step back through the area's own input path, so the editor takes it as it takes typing. A text
 * copied or cut from the field keeps its kinds when it is pasted back whole. A change from
 * elsewhere (new bytes, Convert, the sheet's undo) starts the steps again. With no step to undo or
 * redo, the keys are the sheet's (`undoIsSheets`). The steps kept are bounded by their size, the oldest
 * dropped first.
 */
import type React from 'react';
import { useCallback, useEffect, useRef } from 'react';
import {
  editedStretch,
  stretchOf,
  type LineEnd,
  type Replaced,
  type SplitText,
} from '@shared/tools/bitsmixer/line-ends';
import { letterOf } from '@shared/shortcuts/shortcuts';

/** One edit of the area: what it changed, from `at` in the text and from `endAt` in the kinds */
export interface EditStep {
  at: number;
  removed: string;
  inserted: string;
  endAt: number;
  endsRemoved: LineEnd[];
  endsInserted: LineEnd[];
}

/** What the kept steps may hold together: characters and kinds */
export const STEPS_SIZE = 1 << 22;

const sizeOf = (s: EditStep) =>
  s.removed.length + s.inserted.length + s.endsRemoved.length + s.endsInserted.length + 6;

/** The kinds' change between two lists: their common start and end left out */
function endsChange(before: readonly LineEnd[], after: readonly LineEnd[]) {
  const max = Math.min(before.length, after.length);
  let start = 0;
  while (start < max && before[start] === after[start]) start++;
  let end = 0;
  while (end < max - start && before[before.length - 1 - end] === after[after.length - 1 - end])
    end++;
  return {
    endAt: start,
    endsRemoved: before.slice(start, before.length - end),
    endsInserted: after.slice(start, after.length - end),
  };
}

/** The undo or redo a key asks for in a text field, or null */
export function historyKey(e: KeyboardEvent): 'undo' | 'redo' | null {
  if (e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return null;
  const k = letterOf(e);
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y' && !e.shiftKey && !e.metaKey) return 'redo';
  return null;
}

/**
 * A string of its own with `s`'s characters. A slice of a long string may share the whole string's
 * memory (V8 keeps a slice of 13 characters or more as a view of its parent), so a step holding a
 * slice of a 1 MiB value would keep that value alive. The joined string is flattened into a new one
 * by the slice, which then refers only to that copy.
 */
export const ownCopy = (s: string): string => (s.length < 13 ? s : (' ' + s).slice(1));

/** The area's value set past React's tracking of it, so the input event after it is a change */
const setAreaValue = (area: HTMLTextAreaElement, value: string) =>
  Reflect.set(HTMLTextAreaElement.prototype, 'value', value, area);

/** The areas whose undo keys go on to the sheet; `none`: only while there's no step of their own */
const SHEET_KEYS = 'data-bm-input-keys';
const NONE = 'none';
const keepsNoSteps = (area: HTMLTextAreaElement | null) =>
  !!area?.hasAttribute(SHEET_KEYS) && area.getAttribute(SHEET_KEYS) !== NONE;

/** Undo's and redo's keys in the area are the sheet's: it's only shown, or has no step of its own */
export const undoIsSheets = (area: HTMLTextAreaElement): boolean =>
  area.readOnly || area.getAttribute(SHEET_KEYS) === NONE;

export function useLineEndsEdit(
  areaRef: React.RefObject<HTMLTextAreaElement | null>,
  text: string,
  ends: readonly LineEnd[]
) {
  // The selection an edit is about to type over, the text it was in, and the kind of edit
  const replaced = useRef<(Replaced & { text: string; type: string; composing: boolean }) | null>(
    null
  );
  // The steps to undo (oldest first) and to redo (the next one last), and their size together
  const undos = useRef<EditStep[]>([]);
  const redos = useRef<EditStep[]>([]);
  const size = useRef(0);
  // A step being put back: the text the area is given and its kinds, for the change it makes
  const restoring = useRef<{ text: string; ends: LineEnd[] } | null>(null);
  // The text and kinds of the last edit, as the editor gets them back
  const made = useRef<{ text: string; ends: readonly LineEnd[] } | null>(null);
  // The text last copied or cut from the area, with its kinds
  const clip = useRef<SplitText | null>(null);
  const latest = useRef<{ text: string; ends: readonly LineEnd[] }>({ text, ends });
  latest.current = { text, ends };

  const markKeys = useCallback(() => {
    const area = areaRef.current;
    if (!area || keepsNoSteps(area)) return;
    area.toggleAttribute(SHEET_KEYS, false);
    if (!undos.current.length && !redos.current.length) area.setAttribute(SHEET_KEYS, NONE);
  }, [areaRef]);
  const forget = useCallback(() => {
    undos.current = [];
    redos.current = [];
    size.current = 0;
    markKeys();
  }, [markKeys]);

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
    forget();
  }, [text, ends, forget]);

  useEffect(() => {
    const a = areaRef.current;
    if (!a) return;
    // A step put back (undo) or on again (redo): the area's text and caret, then its input event,
    // which the editor takes as an edit; the kinds are the step's
    const restore = (dir: 'undo' | 'redo') => {
      if (a.readOnly) return;
      const from = dir === 'undo' ? undos.current : redos.current;
      const to = dir === 'undo' ? redos.current : undos.current;
      const step = from[from.length - 1];
      const { text, ends } = latest.current;
      if (!step || a.value !== text) return;
      const [put, take] =
        dir === 'undo' ? [step.removed, step.inserted] : [step.inserted, step.removed];
      const [endsPut, endsTake] =
        dir === 'undo'
          ? [step.endsRemoved, step.endsInserted]
          : [step.endsInserted, step.endsRemoved];
      if (
        text.slice(step.at, step.at + take.length) !== take ||
        step.endAt + endsTake.length > ends.length
      ) {
        forget();
        return;
      }
      from.pop();
      to.push(step);
      const next = {
        text: text.slice(0, step.at) + put + text.slice(step.at + take.length),
        ends: [
          ...ends.slice(0, step.endAt),
          ...endsPut,
          ...ends.slice(step.endAt + endsTake.length),
        ],
      };
      restoring.current = next;
      setAreaValue(a, next.text);
      // An undo selects what came back; a redo leaves the caret after what it typed again
      a.setSelectionRange(dir === 'undo' ? step.at : step.at + put.length, step.at + put.length);
      a.dispatchEvent(new Event('input', { bubbles: true }));
      restoring.current = null;
    };
    markKeys();
    const sheetKeys = () => keepsNoSteps(a) || undoIsSheets(a);
    const keys = (e: KeyboardEvent) => {
      const dir = historyKey(e);
      if (!dir || sheetKeys()) return;
      e.preventDefault();
      e.stopPropagation();
      restore(dir);
    };
    const before = (e: Event) => {
      const type = (e as InputEvent).inputType ?? '';
      const isHistory = type === 'historyUndo' || type === 'historyRedo';
      // The browser's undo is the page's: asked in another field, it comes to the one typed in last
      if (isHistory && a.ownerDocument.activeElement !== a) {
        e.preventDefault();
        return;
      }
      if (isHistory && !keepsNoSteps(a) && !a.readOnly) {
        e.preventDefault();
        restore(type === 'historyUndo' ? 'undo' : 'redo');
        return;
      }
      // A composition is one edit: the selection its first update typed over, in the text before it
      const composing = (e as InputEvent).isComposing === true;
      if (composing && replaced.current?.composing) return;
      replaced.current = {
        start: a.selectionStart,
        end: a.selectionEnd,
        text: a.value,
        type,
        composing,
      };
    };
    const copied = () => {
      const { text, ends } = latest.current;
      if (a.value !== text || a.selectionStart === a.selectionEnd) return;
      const copy = stretchOf(text, ends, a.selectionStart, a.selectionEnd);
      clip.current = { ...copy, text: ownCopy(copy.text) };
    };
    // A new composition: what an earlier one left (one given up, nothing typed) isn't its start
    const composeStart = () => {
      replaced.current = null;
    };
    a.addEventListener('keydown', keys);
    a.addEventListener('compositionstart', composeStart);
    a.addEventListener('beforeinput', before);
    a.addEventListener('copy', copied);
    a.addEventListener('cut', copied);
    return () => {
      a.removeEventListener('keydown', keys);
      a.removeEventListener('compositionstart', composeStart);
      a.removeEventListener('beforeinput', before);
      a.removeEventListener('copy', copied);
      a.removeEventListener('cut', copied);
    };
  }, [areaRef, forget, markKeys]);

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
      // A step put back: its kinds
      const r = restoring.current;
      if (r && r.text === after) {
        restoring.current = null;
        made.current = { text: after, ends: r.ends };
        return [...r.ends];
      }
      const pasted = sel?.type === 'insertFromPaste' || sel?.type === 'insertFromDrop';
      const edit = editedStretch(
        before,
        ends,
        after,
        enter,
        e.target.selectionEnd,
        sel,
        pasted ? (clip.current ?? undefined) : undefined
      );
      const next = edit.ends;
      // An area whose undo is the sheet's records no steps: they would never be used
      if (before !== after && !keepsNoSteps(areaRef.current)) {
        const step: EditStep = {
          at: edit.prefix,
          removed: ownCopy(before.slice(edit.prefix, before.length - edit.suffix)),
          inserted: ownCopy(after.slice(edit.prefix, after.length - edit.suffix)),
          ...endsChange(ends, next),
        };
        // A new edit drops the steps to redo, as the browser drops its redo
        for (const s of redos.current) size.current -= sizeOf(s);
        redos.current = [];
        undos.current.push(step);
        size.current += sizeOf(step);
        let drop = 0;
        while (size.current > STEPS_SIZE && drop < undos.current.length - 1)
          size.current -= sizeOf(undos.current[drop++]);
        if (drop) undos.current.splice(0, drop);
        markKeys();
      }
      made.current = { text: after, ends: next };
      return next;
    },
    [areaRef, markKeys]
  );
}

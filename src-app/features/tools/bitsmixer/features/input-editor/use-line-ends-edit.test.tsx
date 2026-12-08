/**
 * The states a text area's line ends go through (use-line-ends-edit.ts), on long texts: a state
 * keeps a hash of its text and its kinds as runs, so the field's own undo reaches back as far as
 * the states' size allows, not a count of them; on a text of many runs the oldest are dropped.
 */
import { useRef, useState } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { joinLineEnds, splitLineEnds, type LineEnd } from './line-ends';
import { endRuns, keptEnds, textHash, useLineEndsEdit } from './use-line-ends-edit';

/** A text area over `full`, its line ends kept by the hook; Enter types `enter` */
function Area({
  full,
  enter,
  onText,
}: {
  full: string;
  enter: LineEnd;
  onText: (t: string) => void;
}) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const [split, setSplit] = useState(() => splitLineEnds(full));
  const editEnds = useLineEndsEdit(areaRef, split.text, split.ends);
  return (
    <textarea
      ref={areaRef}
      value={split.text}
      onChange={e => {
        const ends = editEnds(split.text, split.ends, e, enter);
        setSplit({ text: e.target.value, ends });
        onText(joinLineEnds(e.target.value, ends));
      }}
    />
  );
}

function area(full: string, enter: LineEnd) {
  let text = full;
  const r = render(<Area full={full} enter={enter} onText={t => (text = t)} />);
  const el = r.container.querySelector('textarea') as HTMLTextAreaElement;
  return { el, text: () => text };
}

/**
 * An input of the area: the browser's beforeinput (the selection as it is), the new value with the
 * caret where the browser leaves it, the change
 */
function input(el: HTMLTextAreaElement, value: string, caret: number, inputType: string) {
  act(() => {
    el.focus();
    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType }));
    Reflect.set(HTMLTextAreaElement.prototype, 'value', value, el);
    el.setSelectionRange(caret, caret);
    fireEvent.change(el);
  });
}

/** `text` typed at `at` (the caret there first) */
function type(el: HTMLTextAreaElement, at: number, text: string) {
  el.setSelectionRange(at, at);
  input(el, el.value.slice(0, at) + text + el.value.slice(at), at + text.length, 'insertText');
}

/** The selection from `from` to `to` deleted */
function remove(el: HTMLTextAreaElement, from: number, to: number) {
  el.setSelectionRange(from, to);
  input(el, el.value.slice(0, from) + el.value.slice(to), from, 'deleteContentBackward');
}

describe('the field’s kept states', () => {
  it('a text’s hash, and its kinds as runs', () => {
    expect(endRuns(['crlf', 'crlf', 'lf', 'crlf'])).toEqual([1, 2, 0, 1, 1, 1]);
    expect(endRuns([])).toEqual([]);
    const ends: LineEnd[] = ['cr', 'cr', 'cr', 'lf'];
    expect(keptEnds({ length: 0, hash: 0, runs: endRuns(ends) })).toEqual(ends);
    expect(textHash('a\nb')).toBe(textHash('a\nb'));
    expect(textHash('a\nb')).not.toBe(textHash('a\nc'));
    expect(textHash('ab')).not.toBe(textHash('ba'));
    expect(Number.isSafeInteger(textHash('x'.repeat(1000)))).toBe(true);
  });

  it('the field’s undo reaches back past a hundred edits on a long CRLF text', () => {
    // 2,000 CRLF lines; Enter types LF, so a line end the undo can't find comes back LF
    const full = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join('\r\n');
    const { el, text } = area(full, 'lf');
    // The first line end deleted, then 150 characters typed at the end, one edit each
    const texts = [el.value];
    remove(el, 6, 7);
    texts.push(el.value);
    for (let k = 0; k < 150; k++) {
      type(el, el.value.length, 'x');
      texts.push(el.value);
    }
    expect(text().startsWith('line 0line 1\r\n')).toBe(true);
    // Ctrl+Z 151 times, the caret after what each puts back: the line end back as CR LF
    for (let k = texts.length - 2; k >= 1; k--) input(el, texts[k], texts[k].length, 'historyUndo');
    input(el, texts[0], 7, 'historyUndo');
    expect(text()).toBe(full);
  });

  it('keeps them by their size: on a long mixed text the oldest are dropped', () => {
    // 40,000 line ends, CRLF and LF in turn: each state's kinds are 40,000 runs, so only a few
    // states fit
    const full =
      'x' + Array.from({ length: 40000 }, (_, i) => (i % 2 ? '\n' : '\r\n') + 'y').join('');
    const { el, text } = area(full, 'cr');
    const texts = [el.value];
    // The first line end (CR LF) deleted, then 5 characters typed at the start
    remove(el, 1, 2);
    texts.push(el.value);
    for (let k = 0; k < 5; k++) {
      type(el, 0, 'z');
      texts.push(el.value);
    }
    // Ctrl+Z: the last edits undo; the delete's state was dropped, so the line end it puts back
    // is Enter's kind (CR), and every other keeps its own
    for (let k = texts.length - 2; k >= 1; k--) input(el, texts[k], 0, 'historyUndo');
    input(el, texts[0], 2, 'historyUndo');
    expect(text()).toBe('x\ry' + full.slice(4));
  });
});

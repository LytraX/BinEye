/**
 * The field's own undo and redo (use-line-ends-edit.ts), on long texts: each edit is a step of the
 * stretch and the kinds it changed, so an undo gives back exactly the text and kinds before it,
 * however long the text; the keys and the browser's history inputs are taken from the browser;
 * the steps are bounded by their size, the oldest dropped first.
 */
import { useRef, useState } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { joinLineEnds, splitLineEnds, type LineEnd } from '@shared/tools/bitsmixer/line-ends';
import { historyKey, ownCopy, STEPS_SIZE, useLineEndsEdit } from './use-line-ends-edit';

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

describe('the field’s own steps', () => {
  it('takes Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, Cmd on a Mac, on any keyboard layout', () => {
    const key = (init: KeyboardEventInit) => historyKey(new KeyboardEvent('keydown', init));
    expect(key({ key: 'z', ctrlKey: true })).toBe('undo');
    expect(key({ key: 'Z', ctrlKey: true, shiftKey: true })).toBe('redo');
    expect(key({ key: 'y', ctrlKey: true })).toBe('redo');
    expect(key({ key: 'z', metaKey: true })).toBe('undo');
    expect(key({ key: 'z', metaKey: true, shiftKey: true })).toBe('redo');
    // A Greek layout: the letter is ζ, the key is Z's
    expect(key({ key: 'ζ', code: 'KeyZ', ctrlKey: true })).toBe('undo');
    expect(key({ key: 'z' })).toBeNull();
    expect(key({ key: 'z', ctrlKey: true, altKey: true })).toBeNull();
    expect(key({ key: 'c', ctrlKey: true })).toBeNull();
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

  it('a line end deleted on a long mixed text comes back as it was, past later edits', () => {
    // 40,000 line ends, CRLF and LF in turn; Enter types CR, so a line end the undo didn't keep
    // would come back CR
    const full =
      'x' + Array.from({ length: 40000 }, (_, i) => (i % 2 ? '\n' : '\r\n') + 'y').join('');
    const { el, text } = area(full, 'cr');
    const texts = [el.value];
    remove(el, 1, 2);
    texts.push(el.value);
    for (let k = 0; k < 5; k++) {
      type(el, 0, 'z');
      texts.push(el.value);
    }
    for (let k = texts.length - 2; k >= 1; k--) input(el, texts[k], 0, 'historyUndo');
    input(el, texts[0], 2, 'historyUndo');
    expect(text()).toBe(full);
  });

  it('Ctrl+Z and Ctrl+Y in the area undo and redo one edit each, the browser’s own kept out', () => {
    const { el, text } = area('a\r\nb', 'lf');
    type(el, 3, 'c');
    type(el, 4, '\n');
    expect(text()).toBe('a\r\nbc\n');
    const press = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      act(() => {
        el.dispatchEvent(e);
      });
      return e.defaultPrevented;
    };
    expect(press({ key: 'z', ctrlKey: true })).toBe(true);
    expect(text()).toBe('a\r\nbc');
    expect([el.selectionStart, el.selectionEnd]).toEqual([4, 4]);
    expect(press({ key: 'z', ctrlKey: true })).toBe(true);
    expect(text()).toBe('a\r\nb');
    // With nothing left to undo the key is still the field's: the sheet never sees it
    expect(press({ key: 'z', ctrlKey: true })).toBe(true);
    expect(text()).toBe('a\r\nb');
    expect(press({ key: 'y', ctrlKey: true })).toBe(true);
    expect(text()).toBe('a\r\nbc');
    expect(press({ key: 'z', ctrlKey: true, shiftKey: true })).toBe(true);
    expect(text()).toBe('a\r\nbc\n');
    // The context menu's Undo: the browser's history input, cancelled and done here
    const history = new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'historyUndo',
    });
    act(() => {
      el.dispatchEvent(history);
    });
    expect(history.defaultPrevented).toBe(true);
    expect(text()).toBe('a\r\nbc');
  });

  it('leaves the undo keys of an area whose undo is the sheet’s (the Report’s) to the sheet', () => {
    const { el, text } = area('a\r\nb', 'lf');
    el.setAttribute('data-bm-input-keys', '');
    type(el, 3, 'c');
    const e = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
      ctrlKey: true,
    });
    const heard = jest.fn();
    document.addEventListener('keydown', heard);
    act(() => {
      el.dispatchEvent(e);
    });
    document.removeEventListener('keydown', heard);
    expect(e.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(text()).toBe('a\r\nbc');
    // It recorded no steps: with its own keys back, Ctrl+Z has nothing to undo
    el.removeAttribute('data-bm-input-keys');
    const again = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'z',
      ctrlKey: true,
    });
    act(() => {
      el.dispatchEvent(again);
    });
    expect(again.defaultPrevented).toBe(true);
    expect(text()).toBe('a\r\nbc');
    expect(el.value).toBe('a\nbc');
  });

  it('copies a step’s stretch with the same characters, short or long', () => {
    // Whether a copy shares its parent's memory is V8's, out of a test's sight: the heap
    // snapshots of the memory proof show it
    const long = 'forty characters of a pasted line......\n'.repeat(3);
    expect(ownCopy(long.slice(5, 50))).toBe(long.slice(5, 50));
    expect(ownCopy('short')).toBe('short');
    expect(ownCopy('')).toBe('');
  });

  it('keeps steps by their size: past it the oldest are dropped', () => {
    const { el, text } = area('a', 'lf');
    // Three pastes of a third of the size each: the first doesn't fit beside the other two
    const big = 'x'.repeat(Math.ceil(STEPS_SIZE / 3));
    for (let k = 0; k < 3; k++) {
      el.setSelectionRange(el.value.length, el.value.length);
      input(el, el.value + big, el.value.length + big.length, 'insertFromPaste');
    }
    const undo = () =>
      act(() => {
        el.dispatchEvent(
          new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'z', ctrlKey: true })
        );
      });
    undo();
    undo();
    expect(text()).toBe('a' + big);
    undo();
    expect(text()).toBe('a' + big);
  });
});

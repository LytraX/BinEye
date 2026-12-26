import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { keyTarget, NumberField, parseNumber } from './number-field';

// The number field: the edge field with spin buttons; keys, the wheel (only with
// the focus), the bounds (a typed text outside them is red and not sent, a step is clamped)
describe('NumberField', () => {
  const root = () => document.querySelector('[data-number-field]') as HTMLElement;
  const view = () => root().querySelector('[role=button]') as HTMLElement;
  const editor = () => root().querySelector('textarea') as HTMLTextAreaElement;
  const up = () => root().querySelector('[data-number-step=up]') as HTMLButtonElement;
  const down = () => root().querySelector('[data-number-step=down]') as HTMLButtonElement;
  const shown = () => (editor() ? editor().value : view().textContent);

  /** The field, holding its value as an owner does */
  function Owner({ start, onChange }: { start: number; onChange?: (n: number) => void }) {
    const [value, setValue] = useState<number | null>(start);
    return (
      <NumberField
        value={value}
        min={1}
        max={100}
        label="Max"
        onChange={n => {
          setValue(n);
          if (n !== null) onChange?.(n);
        }}
      />
    );
  }

  it('reads whole numbers, with thousands separators', () => {
    expect(parseNumber('1,000,000')).toBe(1000000);
    expect(parseNumber(' 64 ')).toBe(64);
    expect(parseNumber('-3')).toBe(-3);
    for (const bad of ['2.5', 'many', '', '1e3']) expect(parseNumber(bad)).toBeNull();
  });

  it('the keys: Up/Down, Shift and PageUp/PageDown by ten steps, Home/End, clamped', () => {
    const b = { min: 1, max: 100, step: 1 };
    const k = (key: string, shiftKey = false) => ({
      key,
      shiftKey,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
    });
    expect(keyTarget(k('ArrowUp'), 5, b)).toBe(6);
    expect(keyTarget(k('ArrowDown'), 5, b)).toBe(4);
    expect(keyTarget(k('ArrowUp', true), 5, b)).toBe(15);
    expect(keyTarget(k('PageDown'), 5, b)).toBe(1);
    expect(keyTarget(k('PageUp'), 95, b)).toBe(100);
    expect(keyTarget(k('Home'), 50, b)).toBe(1);
    expect(keyTarget(k('End'), 50, b)).toBe(100);
    expect(keyTarget(k('ArrowUp'), 100, b)).toBe(100);
    expect(keyTarget(k('a'), 5, b)).toBeNull();
    expect(keyTarget(k('ArrowUp'), 5, { min: 0, max: 1000, step: 5 })).toBe(10);
  });

  it('steps by key at rest and while typing; the value is sent', () => {
    const onChange = jest.fn();
    render(<Owner start={2} onChange={onChange} />);
    fireEvent.keyDown(view(), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(3);
    fireEvent.keyDown(view(), { key: 'End' });
    expect(onChange).toHaveBeenLastCalledWith(100);
    expect(shown()).toBe('100');
    fireEvent.click(view());
    fireEvent.change(editor(), { target: { value: '40' } });
    fireEvent.keyDown(editor(), { key: 'ArrowDown', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(30);
    expect(editor().value).toBe('30');
    fireEvent.keyDown(editor(), { key: 'Home' });
    expect(onChange).toHaveBeenLastCalledWith(1);
  });

  it('a typed number out of bounds is red with the range, and not sent', () => {
    const onChange = jest.fn();
    render(<Owner start={2} onChange={onChange} />);
    fireEvent.click(view());
    fireEvent.change(editor(), { target: { value: '101' } });
    expect(editor().getAttribute('aria-invalid')).toBe('true');
    fireEvent.keyDown(editor(), { key: 'Enter' });
    expect(onChange).not.toHaveBeenCalled();
    // Held as the field's draft, red, until it's right
    expect(view().getAttribute('aria-invalid')).toBe('true');
    expect(view().textContent).toBe('101');
    // A step from an out-of-bounds text is clamped
    fireEvent.keyDown(view(), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(100);
    expect(view().getAttribute('aria-invalid')).toBe('false');
  });

  it('Escape puts the value back', () => {
    const onChange = jest.fn();
    render(<Owner start={7} onChange={onChange} />);
    fireEvent.click(view());
    fireEvent.change(editor(), { target: { value: '55' } });
    fireEvent.keyDown(editor(), { key: 'Escape' });
    expect(onChange).not.toHaveBeenCalled();
    expect(shown()).toBe('7');
  });

  it('the buttons step and are disabled at their bound; they keep the focus where it is', () => {
    const onChange = jest.fn();
    render(<Owner start={2} onChange={onChange} />);
    expect(up().tabIndex).toBe(-1);
    expect(down().disabled).toBe(false);
    fireEvent.pointerDown(down(), { button: 0 });
    fireEvent.pointerUp(window);
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(down().disabled).toBe(true);
    // A press doesn't move the focus: its mousedown's default is prevented
    fireEvent.click(view());
    expect(document.activeElement).toBe(editor());
    expect(fireEvent.mouseDown(up())).toBe(false);
    fireEvent.pointerDown(up(), { button: 0 });
    fireEvent.pointerUp(window);
    expect(onChange).toHaveBeenLastCalledWith(2);
    expect(editor().value).toBe('2');
  });

  it('a held button repeats, after a pause, faster', () => {
    jest.useFakeTimers();
    try {
      const onChange = jest.fn();
      render(<Owner start={10} onChange={onChange} />);
      fireEvent.pointerDown(up(), { button: 0 });
      expect(onChange).toHaveBeenCalledTimes(1);
      act(() => jest.advanceTimersByTime(300));
      expect(onChange).toHaveBeenCalledTimes(1);
      act(() => jest.advanceTimersByTime(1000));
      const held = onChange.mock.calls.length;
      expect(held).toBeGreaterThan(10);
      fireEvent.pointerUp(window);
      act(() => jest.advanceTimersByTime(1000));
      expect(onChange).toHaveBeenCalledTimes(held);
    } finally {
      jest.useRealTimers();
    }
  });

  // The owner's reading, showing and steps; an optional field
  it('takes its owner’s parse, format and step; empty is null when optional', () => {
    const onChange = jest.fn();
    const double = (from: number, dir: 1 | -1) => (dir > 0 ? from * 2 : Math.floor(from / 2));
    render(
      <NumberField
        value={null}
        optional
        min={1}
        max={64}
        emptyFrom={8}
        placeholder="Default (8)"
        label="Size"
        parse={text => (/^\d+ u$/.test(text) ? Number(text.slice(0, -2)) : null)}
        format={n => `${n} u`}
        stepTo={double}
        hint={n => (n === null ? 'the default' : `${n} exactly`)}
        onChange={onChange}
      />
    );
    expect(view().textContent).toBe('Default (8)');
    // From empty, a step starts at emptyFrom: doubled
    fireEvent.keyDown(view(), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(16, '16 u');
    fireEvent.click(view());
    fireEvent.change(editor(), { target: { value: '40 u' } });
    fireEvent.keyDown(editor(), { key: 'ArrowDown' });
    expect(onChange).toHaveBeenLastCalledWith(20, '20 u');
    // Not its form: red
    fireEvent.change(editor(), { target: { value: '20' } });
    expect(editor().getAttribute('aria-invalid')).toBe('true');
    // Emptied: null
    fireEvent.change(editor(), { target: { value: '' } });
    expect(editor().getAttribute('aria-invalid')).toBe('false');
  });

  it('the wheel steps only while the field has the focus, and is consumed then', () => {
    const onChange = jest.fn();
    render(<Owner start={5} onChange={onChange} />);
    const wheel = (deltaY: number, ctrlKey = false) => {
      const e = new WheelEvent('wheel', { deltaY, ctrlKey, bubbles: true, cancelable: true });
      view().dispatchEvent(e);
      return e.defaultPrevented;
    };
    // Without the focus: nothing, and the page (the canvas) has the wheel
    expect(wheel(-100)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    view().focus();
    act(() => {
      expect(wheel(-100)).toBe(true);
    });
    expect(onChange).toHaveBeenLastCalledWith(6);
    act(() => {
      wheel(100);
    });
    expect(onChange).toHaveBeenLastCalledWith(5);
    // The zoom's wheel is never the field's
    onChange.mockClear();
    expect(wheel(-100, true)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });
});

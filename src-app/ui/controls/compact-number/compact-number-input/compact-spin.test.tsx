import '@i18n';
import { act, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { CompactNumberInput } from './compact-number-input';

// The compact number input's spin, on only with its `spin` prop (the Bit
// Range Selector's start and length). Up/Down while typed (Shift by 8), clamped to its bounds and
// sent at once; the wheel only while it has the focus; nothing drawn. Without the prop, nothing of
// it: the arrows and the wheel don't step
describe('CompactNumberInput spin', () => {
  const root = () => document.querySelector('[data-testid=host]') as HTMLElement;
  /** The input's container's first child: the view at rest */
  const view = () => root().firstElementChild?.firstElementChild as HTMLElement;
  const editor = () => root().querySelector('textarea') as HTMLTextAreaElement;

  function Owner({
    start,
    spin,
    onChange,
  }: {
    start: number;
    spin?: { min: number; max: number; bigStep?: number };
    onChange: (n: number) => void;
  }) {
    const [value, setValue] = useState(start);
    return (
      <div data-testid="host">
        <CompactNumberInput
          type="integer"
          base={10}
          bits={16}
          signed={false}
          intValue={BigInt(value)}
          showAnalysis={false}
          noWrap
          maxNonAutoWidth="100%"
          spin={spin}
          onChange={v => {
            setValue(Number(v));
            onChange(Number(v));
          }}
        />
      </div>
    );
  }
  const edit = () => {
    fireEvent.click(view());
    act(() => {
      editor().focus();
    });
  };

  it('Up/Down while typed, Shift by 8, clamped to the bounds; sent at once', () => {
    const onChange = jest.fn();
    render(<Owner start={5} spin={{ min: 0, max: 20, bigStep: 8 }} onChange={onChange} />);
    edit();
    fireEvent.keyDown(editor(), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenLastCalledWith(6);
    expect(editor().value).toBe('6');
    fireEvent.keyDown(editor(), { key: 'ArrowUp', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(14);
    fireEvent.keyDown(editor(), { key: 'ArrowUp', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(20);
    const calls = onChange.mock.calls.length;
    fireEvent.keyDown(editor(), { key: 'ArrowUp' });
    expect(onChange).toHaveBeenCalledTimes(calls);
    // From a number typed: it steps from that one
    fireEvent.change(editor(), { target: { value: '3' } });
    fireEvent.keyDown(editor(), { key: 'ArrowDown', shiftKey: true });
    expect(onChange).toHaveBeenLastCalledWith(0);
    // Still typing, and Enter leaves with the stepped value
    expect(editor()).not.toBeNull();
    fireEvent.keyDown(editor(), { key: 'Enter' });
    expect(view().textContent).toBe('0');
  });

  it('the wheel steps only while it has the focus', () => {
    const onChange = jest.fn();
    render(<Owner start={5} spin={{ min: 0, max: 20 }} onChange={onChange} />);
    const wheel = (target: HTMLElement, deltaY: number, ctrlKey = false) => {
      const e = new WheelEvent('wheel', { deltaY, ctrlKey, bubbles: true, cancelable: true });
      act(() => {
        target.dispatchEvent(e);
      });
      return e.defaultPrevented;
    };
    expect(wheel(view(), -100)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    edit();
    expect(wheel(editor(), -100)).toBe(true);
    expect(onChange).toHaveBeenLastCalledWith(6);
    // The zoom's wheel is never the field's
    onChange.mockClear();
    expect(wheel(editor(), -100, true)).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('nothing drawn, on or off: the input’s elements are the same', () => {
    const { unmount } = render(<Owner start={5} spin={{ min: 0, max: 20 }} onChange={jest.fn()} />);
    const on = root().innerHTML;
    unmount();
    render(<Owner start={5} onChange={jest.fn()} />);
    expect(root().innerHTML).toBe(on);
  });

  it('off by default: the arrows and the wheel do nothing', () => {
    const onChange = jest.fn();
    render(<Owner start={5} onChange={onChange} />);
    edit();
    fireEvent.keyDown(editor(), { key: 'ArrowUp' });
    const e = new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true });
    act(() => {
      editor().dispatchEvent(e);
    });
    expect(e.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(editor().value).toBe('5');
  });
});

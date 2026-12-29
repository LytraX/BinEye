/**
 * The amount stepper: − and + stop at the range's ends (a bottom above 0 too) and never write the
 * amount shown; a stored amount past the top is red, and only − (to the top) moves it; typed, an
 * amount in range is written once on Enter or leaving, Escape gives it up, the arrows step, and
 * one outside the range isn't written but shown red with the number field's words.
 */
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import { HintHost } from '@ui/controls/hint-tooltip';
import { DOCUMENT_UNDO } from '../document-undo';
import { AmountStepper, stepAmount } from './amount-stepper';

const control = (shown: number | null, max: number, disabled = false) => ({
  shown,
  max,
  disabled,
  clampedFrom: null,
});

describe('stepAmount', () => {
  it('stops at both ends of a range from 1, and gives nothing for the amount shown', () => {
    expect(stepAmount(1, -1, 1, 5)).toBeNull();
    expect(stepAmount(1, 1, 1, 5)).toBe(2);
    expect(stepAmount(5, 1, 1, 5)).toBeNull();
    expect(stepAmount(5, -1, 1, 5)).toBe(4);
    // Unset: either button gives the bottom
    expect(stepAmount(null, 1, 1, 5)).toBe(1);
    expect(stepAmount(null, -1, 0, 5)).toBe(0);
  });

  it('past the top, + gives nothing and − gives the top', () => {
    expect(stepAmount(3, 1, 1, 2)).toBeNull();
    expect(stepAmount(3, -1, 1, 2)).toBe(2);
    expect(stepAmount(0, 1, 1, 2)).toBe(1);
  });
});

describe('AmountStepper', () => {
  const minus = () =>
    screen.getByRole('button', { name: i18n.t('controls.amountStepper.decrease') });
  const plus = () =>
    screen.getByRole('button', { name: i18n.t('controls.amountStepper.increase') });

  it('at its bottom of 1, − is disabled and writes nothing; at its top, + is', () => {
    const onAmount = jest.fn();
    const { rerender } = render(
      <AmountStepper control={control(1, 3)} min={1} onAmount={onAmount} />
    );
    expect(minus()).toBeDisabled();
    expect(plus()).toBeEnabled();
    fireEvent.click(minus());
    expect(onAmount).not.toHaveBeenCalled();
    fireEvent.click(plus());
    expect(onAmount).toHaveBeenLastCalledWith(2);
    rerender(<AmountStepper control={control(3, 3)} min={1} onAmount={onAmount} />);
    expect(plus()).toBeDisabled();
    expect(minus()).toBeEnabled();
  });

  it('a stored amount past the top: red with the words, + does nothing, − gives the top', () => {
    const onAmount = jest.fn();
    render(<AmountStepper control={control(3, 2)} min={1} typeable onAmount={onAmount} />);
    const field = screen.getByRole('textbox');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveValue('3');
    expect(plus()).toBeDisabled();
    fireEvent.click(minus());
    expect(onAmount).toHaveBeenLastCalledWith(2);
  });

  it('of so many: the count after it, and the range is still its own', () => {
    const onAmount = jest.fn();
    const { container } = render(
      <AmountStepper control={control(1, 48)} min={1} of={48} typeable onAmount={onAmount} />
    );
    expect(container.textContent).toBe('/ 48');
    const [back, on] = screen.getAllByRole('button');
    expect(back).toBeDisabled();
    fireEvent.click(on);
    expect(onAmount).toHaveBeenCalledWith(2);
  });

  it('with nothing to step through, both buttons are off and a number can still be typed', () => {
    const onAmount = jest.fn();
    render(<AmountStepper control={control(2, 9)} min={1} still typeable onAmount={onAmount} />);
    expect(minus()).toBeDisabled();
    expect(plus()).toBeDisabled();
    const field = screen.getByRole('textbox');
    act(() => field.focus());
    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(onAmount).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: '5' } });
    act(() => field.blur());
    expect(onAmount).toHaveBeenCalledWith(5);
  });

  it('the Words calculator’s stepper (not typeable) is a plain number, never red', () => {
    render(<AmountStepper control={control(4, 8)} onAmount={jest.fn()} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('4')).toBeInTheDocument();
  });

  describe('typed', () => {
    function typed(shown: number, max: number, min = 1) {
      const onAmount = jest.fn();
      render(
        <AmountStepper
          control={control(shown, max)}
          min={min}
          typeable
          label="Occurrence"
          onAmount={onAmount}
        />
      );
      const field = screen.getByRole('textbox', { name: 'Occurrence' });
      act(() => field.focus());
      return { field, onAmount };
    }

    it('writes an amount in range once, on Enter', () => {
      const { field, onAmount } = typed(1, 16777216);
      fireEvent.change(field, { target: { value: '250' } });
      expect(onAmount).not.toHaveBeenCalled();
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(onAmount).toHaveBeenCalledTimes(1);
      expect(onAmount).toHaveBeenLastCalledWith(250);
    });

    it('writes it on leaving too, and nothing for the amount shown', () => {
      const { field, onAmount } = typed(7, 100);
      fireEvent.change(field, { target: { value: '7' } });
      act(() => field.blur());
      expect(onAmount).not.toHaveBeenCalled();
      act(() => field.focus());
      fireEvent.change(field, { target: { value: '12' } });
      act(() => field.blur());
      expect(onAmount).toHaveBeenLastCalledWith(12);
    });

    it('Escape gives it up', () => {
      const { field, onAmount } = typed(1, 100);
      fireEvent.change(field, { target: { value: '50' } });
      fireEvent.keyDown(field, { key: 'Escape' });
      expect(onAmount).not.toHaveBeenCalled();
      expect(field).toHaveValue('1');
    });

    it('takes digits and a minus, and refuses an amount below the range in words', () => {
      const { field, onAmount } = typed(1, 100);
      fireEvent.change(field, { target: { value: '1a' } });
      expect(field).toHaveValue('1');
      fireEvent.change(field, { target: { value: '-3' } });
      act(() => field.blur());
      expect(field).toHaveValue('-3');
      expect(field).toHaveAttribute('aria-invalid', 'true');
      expect(onAmount).not.toHaveBeenCalled();
    });

    it('a key that can’t be typed leaves the selection', () => {
      const { field } = typed(48, 100);
      (field as HTMLInputElement).select();
      // Fired as the browser does before the text changes: false when it was stopped
      const key = (char: string) =>
        fireEvent.keyPress(field, {
          key: char,
          charCode: char.charCodeAt(0),
          which: char.charCodeAt(0),
        });
      expect(key('a')).toBe(false);
      expect(key('-')).toBe(true);
      expect(key('3')).toBe(true);
    });

    it('a refused amount goes with the range it was refused for', () => {
      const props = { typeable: true, label: 'Frame', onAmount: jest.fn() };
      const { rerender } = render(<AmountStepper {...props} control={control(48, 48)} min={1} />);
      const field = screen.getByRole('textbox', { name: 'Frame' });
      act(() => field.focus());
      fireEvent.change(field, { target: { value: '60' } });
      act(() => field.blur());
      expect(field).toHaveValue('60');
      rerender(<AmountStepper {...props} control={control(48, 120)} min={1} />);
      expect(field).toHaveValue('48');
      expect(field).not.toHaveAttribute('aria-invalid');
      // The same range again: it was another file's
      rerender(<AmountStepper {...props} control={control(48, 48)} min={1} />);
      expect(field).toHaveValue('48');
    });

    it('leaves undo to the document while nothing is typed, and shows what it brings back', () => {
      const props = { typeable: true, label: 'Frame', onAmount: jest.fn() };
      const { rerender } = render(<AmountStepper {...props} control={control(7, 48)} min={1} />);
      const field = screen.getByRole('textbox', { name: 'Frame' });
      act(() => field.focus());
      expect(field).toHaveAttribute(DOCUMENT_UNDO);
      fireEvent.change(field, { target: { value: '9' } });
      expect(field).not.toHaveAttribute(DOCUMENT_UNDO);
      fireEvent.keyDown(field, { key: 'ArrowUp' });
      expect(field).toHaveAttribute(DOCUMENT_UNDO);
      rerender(<AmountStepper {...props} control={control(6, 48)} min={1} />);
      expect(field).toHaveValue('6');
    });

    it('the amount’s own text isn’t typed: undone, the field shows what is there and writes nothing', () => {
      const onAmount = jest.fn();
      const props = { typeable: true, label: 'Shift', onAmount };
      const { rerender } = render(<AmountStepper {...props} control={control(20, 25)} min={1} />);
      const field = screen.getByRole('textbox', { name: 'Shift' });
      act(() => field.focus());
      // As the browser's own undo of a typed 7 leaves it
      fireEvent.change(field, { target: { value: '7' } });
      fireEvent.change(field, { target: { value: '20' } });
      expect(field).toHaveAttribute(DOCUMENT_UNDO);
      rerender(<AmountStepper {...props} control={control(4, 25)} min={1} />);
      expect(field).toHaveValue('4');
      // Typed, and written meanwhile by another
      fireEvent.change(field, { target: { value: '9' } });
      rerender(<AmountStepper {...props} control={control(5, 25)} min={1} />);
      expect(field).toHaveValue('9');
      rerender(<AmountStepper {...props} control={control(9, 25)} min={1} />);
      rerender(<AmountStepper {...props} control={control(6, 25)} min={1} />);
      expect(field).toHaveValue('6');
      act(() => field.blur());
      expect(onAmount).not.toHaveBeenCalled();
    });

    it.each([
      ['-3', 0, Number.MAX_SAFE_INTEGER, '-3 is too small, 0 or more: the node keeps 39'],
      ['50', -Number.MAX_SAFE_INTEGER, 40, '50 is too large, 40 or less: the node keeps 39'],
      ['60', 1, 48, '60 is outside 1 to 48: the node keeps 39'],
      ['9007199254740993', 0, Number.MAX_SAFE_INTEGER, /outside 0 to 9007199254740991/],
    ])('refuses %s with the end it is past (%s to %s)', async (text, min, max, words) => {
      render(
        <AmountStepper
          control={control(39, max)}
          min={min}
          typeable
          label="F"
          onAmount={jest.fn()}
        />
      );
      const field = screen.getByRole('textbox');
      act(() => field.focus());
      fireEvent.change(field, { target: { value: text } });
      act(() => field.blur());
      render(<HintHost />);
      fireEvent.mouseOver(field);
      expect(await screen.findByText(words)).toBeInTheDocument();
    });

    it('the arrows step as the buttons do', () => {
      const { field, onAmount } = typed(2, 3);
      fireEvent.keyDown(field, { key: 'ArrowUp' });
      expect(onAmount).toHaveBeenLastCalledWith(3);
      fireEvent.keyDown(field, { key: 'ArrowDown' });
      expect(onAmount).toHaveBeenLastCalledWith(1);
    });

    it('the arrows step from a number that is being typed', () => {
      const { field, onAmount } = typed(7, 48);
      fireEvent.change(field, { target: { value: '25' } });
      fireEvent.keyDown(field, { key: 'ArrowUp' });
      expect(onAmount.mock.calls).toEqual([[26]]);
      fireEvent.change(field, { target: { value: '99' } });
      fireEvent.keyDown(field, { key: 'ArrowDown' });
      expect(onAmount).toHaveBeenLastCalledWith(48);
      fireEvent.change(field, { target: { value: '' } });
      fireEvent.keyDown(field, { key: 'ArrowUp' });
      expect(onAmount).toHaveBeenLastCalledWith(8);
    });

    it('outside the range: not written, red, with the number field’s words', async () => {
      const { field, onAmount } = typed(2, 2);
      fireEvent.change(field, { target: { value: '3' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      act(() => field.blur());
      expect(onAmount).not.toHaveBeenCalled();
      expect(field).toHaveValue('3');
      expect(field).toHaveAttribute('aria-invalid', 'true');
      render(<HintHost />);
      fireEvent.mouseOver(field);
      const words = i18n.t('controls.numberField.outOfRange', {
        value: '3',
        min: 1,
        max: 2,
        kept: 2,
      });
      expect(words).toBe('3 is outside 1 to 2: the node keeps 2');
      expect(await screen.findByText(words)).toBeInTheDocument();
      // Focused again, the refused amount stays to be corrected
      act(() => field.focus());
      expect(field).toHaveValue('3');
    });

    describe('an arrow held down', () => {
      let now = 0;
      let slow = 0;
      const down = (field: HTMLElement, repeat = true) =>
        fireEvent.keyDown(field, { key: 'ArrowUp', repeat });
      const Held = ({ onAmount }: { onAmount: (n: number) => void }) => {
        const [shown, setShown] = useState(1);
        const write = (n: number) => {
          now += slow;
          onAmount(n);
          setShown(n);
        };
        return <AmountStepper control={control(shown, 48)} min={1} typeable onAmount={write} />;
      };
      const start = () => {
        const onAmount = jest.fn<undefined, [number]>();
        render(<Held onAmount={onAmount} />);
        const field = screen.getByRole<HTMLInputElement>('textbox');
        act(() => field.focus());
        return { field, wrote: () => onAmount.mock.calls.map(([n]) => n) };
      };
      const pass = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

      beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['performance'] });
        now = slow = 0;
        jest.spyOn(performance, 'now').mockImplementation(() => now);
        jest
          .spyOn(window, 'requestAnimationFrame')
          .mockImplementation(frame => setTimeout(() => frame(0), 0) as unknown as number);
      });
      afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
      });

      it('steps at each repeat while a step is fast', () => {
        const { field, wrote } = start();
        down(field, false);
        expect(wrote()).toEqual([2]);
        for (let i = 0; i < 3; i++) {
          down(field);
          pass(5);
        }
        expect(wrote()).toEqual([2, 3, 4, 5]);
      });

      it('takes the repeats that came during a slow step together, after as long a rest', () => {
        slow = 100;
        const { field, wrote } = start();
        down(field);
        pass(5);
        expect(wrote()).toEqual([2]);
        for (let i = 0; i < 3; i++) down(field);
        pass(90);
        expect(wrote()).toEqual([2]);
        pass(20);
        expect(wrote()).toEqual([2, 5]);
      });

      it('takes what waits as the key is let go, and before another key or leaving', () => {
        slow = 100;
        const { field, wrote } = start();
        down(field);
        down(field);
        fireEvent.keyUp(field, { key: 'ArrowUp' });
        expect(wrote()).toEqual([3]);
        down(field);
        fireEvent.keyDown(field, { key: 'z', ctrlKey: true });
        expect(wrote()).toEqual([3, 4]);
        down(field);
        act(() => field.blur());
        expect(wrote()).toEqual([3, 4, 5]);
        pass(500);
        expect(wrote()).toEqual([3, 4, 5]);
      });
    });
  });
});

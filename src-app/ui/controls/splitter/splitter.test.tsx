import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { clampSize, sizeForKey, Splitter } from './splitter';

const limits = { min: 200, max: 420 };

describe('clampSize', () => {
  it('keeps a size between the limits, in whole pixels', () => {
    expect(clampSize(300, limits)).toBe(300);
    expect(clampSize(150, limits)).toBe(200);
    expect(clampSize(999, limits)).toBe(420);
    expect(clampSize(232.6, limits)).toBe(233);
    expect(clampSize(Number.NaN, limits)).toBe(200);
  });
});

describe('sizeForKey', () => {
  const steps = { ...limits, step: 16 };
  it('steps by 16 with Left and Right, and goes to the limits with Home and End', () => {
    expect(sizeForKey('ArrowRight', 232, steps)).toBe(248);
    expect(sizeForKey('ArrowLeft', 232, steps)).toBe(216);
    expect(sizeForKey('ArrowLeft', 210, steps)).toBe(200);
    expect(sizeForKey('ArrowRight', 410, steps)).toBe(420);
    expect(sizeForKey('Home', 300, steps)).toBe(200);
    expect(sizeForKey('End', 300, steps)).toBe(420);
    expect(sizeForKey('ArrowUp', 300, steps)).toBeNull();
    expect(sizeForKey('a', 300, steps)).toBeNull();
  });

  it('Up and Down for a horizontal splitter; a splitter on the start edge steps the other way', () => {
    expect(sizeForKey('ArrowDown', 300, steps, 'horizontal')).toBe(316);
    expect(sizeForKey('ArrowLeft', 300, steps, 'horizontal')).toBeNull();
    expect(sizeForKey('ArrowRight', 300, steps, 'vertical', -1)).toBe(284);
  });
});

function Harness({
  initial = 232,
  onChange,
}: {
  initial?: number;
  onChange?: (v: number) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <div style={{ position: 'relative', width: value }}>
      <Splitter
        value={value}
        min={200}
        max={420}
        defaultValue={232}
        label="Resize the panel"
        onChange={v => {
          setValue(v);
          onChange?.(v);
        }}
      />
    </div>
  );
}

describe('Splitter', () => {
  it('is a separator with its values, stepped by the keyboard', () => {
    render(<Harness />);
    const handle = screen.getByRole('separator', { name: 'Resize the panel' });
    expect(handle).toHaveAttribute('tabindex', '0');
    expect(handle).toHaveAttribute('aria-valuenow', '232');
    expect(handle).toHaveAttribute('aria-valuemin', '200');
    expect(handle).toHaveAttribute('aria-valuemax', '420');
    expect(handle).toHaveAttribute('aria-orientation', 'vertical');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle).toHaveAttribute('aria-valuenow', '248');
    fireEvent.keyDown(handle, { key: 'End' });
    expect(handle).toHaveAttribute('aria-valuenow', '420');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    expect(handle).toHaveAttribute('aria-valuenow', '420');
    fireEvent.keyDown(handle, { key: 'Home' });
    expect(handle).toHaveAttribute('aria-valuenow', '200');
  });

  it('a drag moves the edge by the pointer, clamped, with a cover while it lasts', () => {
    const onChange = jest.fn();
    render(<Harness onChange={onChange} />);
    const handle = screen.getByRole('separator');
    fireEvent.mouseDown(handle, { button: 0, clientX: 232 });
    // The cover goes up at the first move, so a click's release still lands on the handle
    expect(document.querySelector('[data-splitter-cover]')).toBeNull();
    fireEvent.mouseMove(window, { buttons: 1, clientX: 300 });
    expect(document.querySelector('[data-splitter-cover]')).not.toBeNull();
    expect(handle).toHaveAttribute('aria-valuenow', '300');
    fireEvent.mouseMove(window, { buttons: 1, clientX: 50 });
    expect(handle).toHaveAttribute('aria-valuenow', '200');
    fireEvent.mouseMove(window, { buttons: 1, clientX: 900 });
    expect(handle).toHaveAttribute('aria-valuenow', '420');
    fireEvent.mouseUp(window, { clientX: 900 });
    expect(document.querySelector('[data-splitter-cover]')).toBeNull();
    // After the release, moves change nothing
    onChange.mockClear();
    fireEvent.mouseMove(window, { buttons: 1, clientX: 300 });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('starts from the pane as shown when it is shown smaller than its size', () => {
    const onChange = jest.fn();
    render(<Harness initial={380} onChange={onChange} />);
    const handle = screen.getByRole('separator');
    // The pane capped to 300 px by the room there is
    jest
      .spyOn(handle.parentElement as HTMLElement, 'getBoundingClientRect')
      .mockReturnValue({ width: 300, height: 500 } as DOMRect);
    fireEvent.keyDown(handle, { key: 'ArrowLeft' });
    expect(onChange).toHaveBeenLastCalledWith(284);
    // Now 284, under the 300 shown: a drag starts from 284
    fireEvent.mouseDown(handle, { button: 0, clientX: 300 });
    fireEvent.mouseMove(window, { buttons: 1, clientX: 290 });
    expect(onChange).toHaveBeenLastCalledWith(274);
    fireEvent.mouseUp(window);
  });

  it('a double-click goes back to the default; nothing is sent when the size stays', () => {
    const onChange = jest.fn();
    render(<Harness initial={380} onChange={onChange} />);
    const handle = screen.getByRole('separator');
    fireEvent.doubleClick(handle);
    expect(handle).toHaveAttribute('aria-valuenow', '232');
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.doubleClick(handle);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

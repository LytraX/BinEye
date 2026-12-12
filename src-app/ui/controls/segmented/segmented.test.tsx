import { fireEvent, render, screen } from '@testing-library/react';
import { Segmented, stepOption } from './segmented';

describe('stepOption', () => {
  it('moves to the next or previous option and stops at the ends', () => {
    const values = ['a', 'b', 'c'];
    expect(stepOption(values, 'a', 1)).toBe('b');
    expect(stepOption(values, 'c', 1)).toBe('c');
    expect(stepOption(values, 'a', -1)).toBe('a');
    expect(stepOption(values, 'b', -1)).toBe('a');
    expect(stepOption(values, 'x', 1)).toBe('a');
  });
});

describe('Segmented', () => {
  const options = [
    { value: 'pkcs7', label: 'PKCS #7' },
    { value: 'none', label: 'None' },
  ] as const;

  it('is a radio group: a click and the arrow keys choose', () => {
    const onChange = jest.fn();
    render(<Segmented options={options} value="pkcs7" label="Padding" onChange={onChange} />);
    const radios = screen.getAllByRole('radio');
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(radios[1]);
    expect(onChange).toHaveBeenLastCalledWith('none');
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenLastCalledWith('none');
    // A click on the chosen one changes nothing
    onChange.mockClear();
    fireEvent.click(radios[0]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does nothing while disabled', () => {
    const onChange = jest.fn();
    render(
      <Segmented options={options} value="pkcs7" label="Padding" disabled onChange={onChange} />
    );
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowRight' });
    expect(onChange).not.toHaveBeenCalled();
  });
});

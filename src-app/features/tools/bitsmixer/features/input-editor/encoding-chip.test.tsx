import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EncodingChip } from './encoding-chip';

// The encoding menu (task 114 fix 1): it opened by hand with nothing listening for a press
// outside, so it stayed open over the sheet. Since task 118 it is the encoding control: a search
// field over the encodings' list
describe('EncodingChip', () => {
  const chip = () => document.querySelector('[data-bm-input-encoding]') as HTMLElement;
  const menuOpen = () => chip().getAttribute('aria-expanded') === 'true';
  const pointerDown = (el: Element) =>
    act(() => {
      el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    });

  it('opens on a click and closes on a press outside it, then opens again', () => {
    render(
      <div>
        <div data-testid="sheet">sheet</div>
        <EncodingChip encoding="utf-8" onPick={() => undefined} />
      </div>
    );
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
    expect(screen.getAllByRole('option').length).toBe(40);
    pointerDown(screen.getByTestId('sheet'));
    expect(menuOpen()).toBe(false);
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
  });

  it('a press inside the menu leaves it open; a pick closes it and names the encoding', () => {
    const onPick = jest.fn();
    render(<EncodingChip encoding="utf-8" onPick={onPick} />);
    fireEvent.click(chip());
    const item = screen.getByRole('option', { name: /UTF-16 LE/ });
    pointerDown(item);
    expect(menuOpen()).toBe(true);
    fireEvent.click(item);
    expect(onPick).toHaveBeenCalledWith('utf-16le');
    expect(menuOpen()).toBe(false);
  });

  it('closes on Escape', () => {
    render(<EncodingChip encoding="utf-8" onPick={() => undefined} />);
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(menuOpen()).toBe(false);
  });

  it('offers every encoding of the table, grouped, and finds one by a search', () => {
    const onPick = jest.fn();
    render(<EncodingChip encoding="windows-1253" onPick={onPick} />);
    expect(chip().textContent).toContain('WIN-1253');
    fireEvent.click(chip());
    const groups = screen.getAllByRole('group').map(g => g.getAttribute('aria-label'));
    expect(groups).toEqual([
      'Common encodings',
      'Unicode',
      'ISO-8859',
      'Windows',
      'Mac',
      'DOS',
      'KOI8',
    ]);
    expect(screen.getByRole('option', { name: /Greek \(Windows-1253\)/ })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'dos greek' } });
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual([
      'DOS Greek (737)CP737',
      'DOS Greek 2 (869)CP869',
    ]);
    // Enter picks the first match; the arrows move through them
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith('ibm869');
  });

  it('shows an id this build lacks as itself', () => {
    render(<EncodingChip encoding="shift_jis" onPick={() => undefined} />);
    expect(chip().textContent).toContain('SHIFT_JIS');
    expect(chip().getAttribute('title')).toContain('doesn’t have');
  });
});

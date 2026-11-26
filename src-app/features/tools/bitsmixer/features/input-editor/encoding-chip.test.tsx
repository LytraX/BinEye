import '@i18n';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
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
    expect(screen.getAllByRole('option').length).toBe(48);
    pointerDown(screen.getByTestId('sheet'));
    expect(menuOpen()).toBe(false);
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
  });

  it('a press inside the menu leaves it open; a pick closes it and names the encoding', async () => {
    const onPick = jest.fn();
    render(<EncodingChip encoding="utf-8" onPick={onPick} />);
    fireEvent.click(chip());
    const item = screen.getByRole('option', { name: /UTF-16 LE/ });
    pointerDown(item);
    expect(menuOpen()).toBe(true);
    fireEvent.click(item);
    // Named once its codec is here (a CJK encoding's chunk loads first: task 135)
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('utf-16le'));
    expect(menuOpen()).toBe(false);
  });

  it('closes on Escape', () => {
    render(<EncodingChip encoding="utf-8" onPick={() => undefined} />);
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(menuOpen()).toBe(false);
  });

  it('offers every encoding of the table, grouped, and finds one by a search', async () => {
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
      'Japanese',
      'Chinese',
      'Korean',
      'Thai',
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
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('ibm869'));
  });

  it('picks a CJK encoding once its chunk is loaded (task 135)', async () => {
    const onPick = jest.fn();
    render(<EncodingChip encoding="utf-8" onPick={onPick} />);
    fireEvent.click(chip());
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'sjis' } });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    await waitFor(() => expect(onPick).toHaveBeenCalledWith('shift_jis'));
    expect(encodingOf('shift_jis')?.ready).toBe(true);
  });

  it('shows an id this build lacks as itself', () => {
    render(<EncodingChip encoding="euc-tw" onPick={() => undefined} />);
    expect(chip().textContent).toContain('EUC-TW');
    expect(chip().getAttribute('title')).toContain('doesn’t have');
  });
});

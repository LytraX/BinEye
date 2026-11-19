import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EncodingChip } from './encoding-chip';

// The encoding menu (task 114 fix 1): it opened by hand with nothing listening for a press
// outside, so it stayed open over the sheet
describe('EncodingChip', () => {
  const chip = () => document.querySelector('[data-bm-input-encoding]') as HTMLElement;
  const menuOpen = () => chip().getAttribute('aria-expanded') === 'true';

  it('opens on a click and closes on a press outside it, then opens again', () => {
    render(
      <div>
        <div data-testid="sheet">sheet</div>
        <EncodingChip encoding="utf-8" onPick={() => undefined} />
      </div>
    );
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
    expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(1);
    act(() => {
      screen
        .getByTestId('sheet')
        .dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    });
    expect(menuOpen()).toBe(false);
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
  });

  it('a press inside the menu leaves it open; a pick closes it and names the encoding', () => {
    const onPick = jest.fn();
    render(<EncodingChip encoding="utf-8" onPick={onPick} />);
    fireEvent.click(chip());
    const item = screen.getByRole('menuitem', { name: 'UTF-16 LE' });
    act(() => {
      item.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
    });
    expect(menuOpen()).toBe(true);
    fireEvent.click(item);
    expect(onPick).toHaveBeenCalledWith('utf-16le');
    expect(menuOpen()).toBe(false);
  });

  it('closes on Escape', () => {
    render(<EncodingChip encoding="utf-8" onPick={() => undefined} />);
    fireEvent.click(chip());
    expect(menuOpen()).toBe(true);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(menuOpen()).toBe(false);
  });
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import '@i18n';
import { NumConverterPicker } from './num-converter-picker';
import { CHIP_GAP, chipsThatFit } from './chips-that-fit';

// The bits sheet toolbar's Formats control: a focusable trigger that opens the format picker

/** ClickAwayListener starts listening on the tick after it mounts */
const nextTick = () => act(() => new Promise<void>(resolve => setTimeout(resolve, 0)));

function setup(value = ['A2', 'A8', 'A16']) {
  render(<NumConverterPicker value={value} onChange={jest.fn()} />);
  return screen.getByRole('button', { name: /^Formats: / });
}

describe('NumConverterPicker trigger', () => {
  it('is a focusable button that names its formats', () => {
    const trigger = setup();

    expect(trigger).toHaveAttribute('tabindex', '0');
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAccessibleName('Formats: A2, A8, A16');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['Enter', ' '])('opens with %j and moves focus into the picker', key => {
    const trigger = setup();

    trigger.focus();
    fireEvent.keyDown(trigger, { key });

    const dialog = screen.getByRole('dialog');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(trigger).toHaveAttribute('aria-controls', dialog.id);
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('closes with Escape from inside the picker and gives focus back to the trigger', () => {
    const trigger = setup();

    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();
  });

  it('closes on a click away and gives focus back to the trigger', async () => {
    const trigger = setup();

    fireEvent.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await nextTick();
    fireEvent.click(document.body);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('toggles on its own clicks', async () => {
    const trigger = setup();

    fireEvent.click(trigger);
    await nextTick();
    fireEvent.click(trigger);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows None with no formats', () => {
    const trigger = setup([]);

    expect(trigger).toHaveTextContent('None');
    expect(trigger).toHaveAccessibleName('Formats: None');
  });
});

describe('chipsThatFit', () => {
  const chip = 20;

  it('keeps every chip when they all fit', () => {
    expect(chipsThatFit([chip, chip, chip], 30, 3 * chip + 2 * CHIP_GAP)).toBe(3);
    expect(chipsThatFit([], 30, 0)).toBe(0);
  });

  it('leaves room for the +N chip when they do not', () => {
    // 2 chips and +N: 20 + 3 + 20 + 3 + 30 = 76
    expect(chipsThatFit([chip, chip, chip, chip], 30, 76)).toBe(2);
    expect(chipsThatFit([chip, chip, chip, chip], 30, 75)).toBe(1);
  });

  it('can show the +N chip alone', () => {
    expect(chipsThatFit([chip, chip], 30, 40)).toBe(0);
  });
});

/**
 * The choice chip's menu and its greyed choices: a row's control with its own button (not the
 * edge's item), a greyed choice never picked, the keys and the pointer passing over it, and a menu
 * with no current choice starting on the first that can be picked.
 */
import { fireEvent, render } from '@testing-library/react';
import { ChoiceChip } from './choice-chip';

const choices = [
  { value: 'a', label: 'A', disabled: true, detail: 'not here' },
  { value: 'b', label: 'B' },
  { value: 'c', label: 'C', disabled: true },
  { value: 'd', label: 'D' },
] as const;

function open(current: 'a' | 'b' | 'c' | 'd' | null) {
  const onPick = jest.fn();
  const view = render(
    <ChoiceChip label="pick" choices={choices} current={current} data="probe" onPick={onPick} />
  );
  const chip = view.container.querySelector('[data-bm-check-chip="probe"]') as HTMLElement;
  fireEvent.click(chip);
  const menu = document.body.querySelector('[data-bm-check-menu="probe"]') as HTMLElement;
  const choice = (v: string) =>
    document.body.querySelector(`[data-bm-check-choice="${v}"]`) as HTMLElement;
  return { view, chip, menu, choice, onPick };
}

it('is a button of its own, not an edge item', () => {
  const { view, chip } = open('b');
  expect(chip.tagName).toBe('BUTTON');
  expect(chip.querySelector('[data-edge-chevron]')).toBeNull();
  view.unmount();
});

it('starts on the first choice that can be picked when none is current', () => {
  const { view, menu, onPick } = open(null);
  fireEvent.keyDown(menu, { key: 'Enter' });
  expect(onPick).toHaveBeenCalledWith('b');
  view.unmount();
});

it('greys a choice: never picked, passed over by the keys and the pointer', () => {
  const { view, menu, choice, onPick } = open('b');
  expect(choice('a').getAttribute('aria-disabled')).toBe('true');
  expect(choice('a').textContent).toContain('not here');
  fireEvent.click(choice('a'));
  expect(onPick).not.toHaveBeenCalled();
  // From B: down passes C to D; the pointer over A doesn't move off D; End is D, Home is B
  fireEvent.keyDown(menu, { key: 'ArrowDown' });
  fireEvent.pointerMove(choice('a'));
  fireEvent.keyDown(menu, { key: 'Enter' });
  expect(onPick).toHaveBeenLastCalledWith('d');
  view.unmount();

  const again = open('d');
  fireEvent.keyDown(again.menu, { key: 'Home' });
  fireEvent.keyDown(again.menu, { key: 'Enter' });
  expect(again.onPick).toHaveBeenLastCalledWith('b');
  again.view.unmount();
});

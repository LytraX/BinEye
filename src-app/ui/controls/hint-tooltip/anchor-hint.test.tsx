import { act, fireEvent, render, screen } from '@testing-library/react';
import createCache from '@emotion/cache';
import { useTooltipSettings } from '@utils/store/tooltip-settings';
import { addWindowCache } from '@ui/window-portal/window-styles';
import { HintHost, hintProps, warningAt, type HintParts } from './anchor-hint';
import { HELP_DELAY_MS, HINT_DELAY_MS } from './hint-tooltip';

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  act(() => useTooltipSettings.setState({ showTooltips: true }));
  jest.useRealTimers();
});

const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
const shown = () => screen.queryAllByRole('tooltip').map(t => t.textContent);

function draw(outer: HintParts, inner: HintParts) {
  render(
    <>
      <HintHost />
      <div data-testid="outer" {...hintProps(outer)}>
        <span data-testid="inner" {...hintProps(inner)} />
      </div>
    </>
  );
  return { outer: screen.getByTestId('outer'), inner: screen.getByTestId('inner') };
}

it('shows a state after a tenth of a second and help after half a second', () => {
  const { outer, inner } = draw({ help: 'What it does' }, { state: 'What it is' });
  fireEvent.mouseOver(inner);
  wait(HINT_DELAY_MS);
  expect(shown()).toEqual(['What it is']);
  fireEvent.mouseLeave(inner);
  fireEvent.mouseOver(outer);
  wait(HINT_DELAY_MS);
  expect(shown()).toEqual([]);
  wait(HELP_DELAY_MS - HINT_DELAY_MS);
  expect(shown()).toEqual(['What it does']);
});

it('doesn’t come after a press in the moment the pointer arrives', () => {
  const { inner } = draw({ state: null }, { state: 'What it is' });
  act(() => {
    inner.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    inner.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  });
  wait(HELP_DELAY_MS);
  expect(shown()).toEqual([]);
});

it('says the state first, and only the state with the switch off', () => {
  const { inner } = draw({ state: null }, { help: 'What it does', state: 'What it is' });
  fireEvent.mouseOver(inner);
  wait(HINT_DELAY_MS);
  expect(shown()).toEqual(['What it is\nWhat it does']);
  act(() => useTooltipSettings.setState({ showTooltips: false }));
  expect(shown()).toEqual(['What it is']);
});

it('leaves the hover to the element round it when it has nothing to say', () => {
  const { inner } = draw({ state: 'The row' }, { help: 'What the mark does' });
  act(() => useTooltipSettings.setState({ showTooltips: false }));
  fireEvent.mouseOver(inner);
  wait(HELP_DELAY_MS);
  expect(shown()).toEqual(['The row']);
});

it('shows a mark’s warning until the field says that the pointer left it', () => {
  render(
    <>
      <HintHost />
      <span data-testid="mark" data-warning="No such slot" />
    </>
  );
  const mark = screen.getByTestId('mark');
  act(() => warningAt(mark));
  wait(HINT_DELAY_MS);
  expect(shown()).toEqual(['No such slot']);
  act(() => warningAt(undefined));
  expect(shown()).toEqual([]);
});

it('makes its styles in the window its element is in', () => {
  const place = document.createElement('div');
  document.head.append(place);
  const drop = addWindowCache(window, createCache({ key: 'other', container: place }));
  const { inner } = draw({ state: null }, { state: 'What it is' });
  fireEvent.mouseOver(inner);
  wait(HINT_DELAY_MS);
  expect(screen.getByRole('tooltip').className).toContain('other-');
  drop();
  place.remove();
});

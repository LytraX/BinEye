import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import type { ChannelSet } from '@shared/domain/channels';
import { ChannelSwitches, DOUBLE_CLICK_WAIT } from './channel-switches';

const sent: [ChannelSet, boolean][] = [];

function Held({ start = 'rgba' as ChannelSet }) {
  const [value, setValue] = useState(start);
  return (
    <ChannelSwitches
      value={value}
      label="Channels"
      onChange={(v, again) => {
        sent.push([v, again]);
        setValue(v);
      }}
    />
  );
}

const names = ['r', 'g', 'b', 'a'] as const;
type Name = (typeof names)[number];
const button = (name: Name) =>
  screen.getByRole('switch', { name: i18n.t(`controls.channels.${name}`) });
const on = () => names.filter(n => button(n).getAttribute('aria-checked') === 'true');
const wait = (ms: number) => act(() => void jest.advanceTimersByTime(ms));

/** The events of a mouse click, the `nth` of its run */
function click(name: Name, nth = 1) {
  fireEvent.pointerDown(button(name));
  fireEvent.click(button(name), { detail: nth });
}

describe('ChannelSwitches', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    sent.length = 0;
  });
  afterEach(() => jest.useRealTimers());

  it('shows a click at once and sends it when no second one follows', () => {
    render(<Held />);
    click('g');
    expect(on()).toEqual(['r', 'b', 'a']);
    expect(sent).toEqual([]);
    wait(DOUBLE_CLICK_WAIT);
    expect(sent).toEqual([['rba', false]]);
  });

  it('sends a double click as one change, and again brings all back', () => {
    render(<Held />);
    click('b', 1);
    click('b', 2);
    wait(1000);
    expect(sent).toEqual([['b', false]]);
    click('b', 1);
    click('b', 2);
    wait(1000);
    expect(sent).toEqual([
      ['b', false],
      ['rgba', false],
    ]);
  });

  it('puts a slow double click in the place of its first click', () => {
    render(<Held />);
    click('r', 1);
    wait(DOUBLE_CLICK_WAIT + 100);
    click('r', 2);
    expect(sent).toEqual([
      ['gba', false],
      ['r', true],
    ]);
  });

  it('changes nothing more with the further clicks of a double click', () => {
    render(<Held />);
    for (const nth of [1, 2, 3, 4]) click('r', nth);
    wait(1000);
    expect(sent).toEqual([['r', false]]);
    expect(on()).toEqual(['r']);
    // The next series counts again
    for (const nth of [1, 2, 3]) click('r', nth);
    wait(1000);
    expect(sent.slice(1)).toEqual([['rgba', false]]);
    click('r', 1);
    wait(1000);
    expect(sent.at(-1)).toEqual(['gba', false]);
  });

  it('counts two quick clicks on different switches as two', () => {
    render(<Held />);
    click('r', 1);
    click('g', 2);
    wait(1000);
    expect(sent).toEqual([
      ['gba', false],
      ['ba', false],
    ]);
  });

  it('takes no click of a series that began on something else', () => {
    render(<Held />);
    // Its first click was on a button that these switches took the place of
    click('a', 2);
    click('a', 3);
    wait(1000);
    // The same with an earlier click here
    click('r', 1);
    wait(1000);
    sent.length = 0;
    fireEvent.pointerDown(document.body);
    click('r', 2);
    wait(1000);
    expect(sent).toEqual([]);
    expect(on()).toEqual(['g', 'b', 'a']);
    click('r', 1);
    wait(1000);
    expect(sent).toEqual([['rgba', false]]);
  });

  it('sends a waiting click before a press or a key elsewhere, and when it goes away', () => {
    const { unmount } = render(<Held />);
    click('r');
    fireEvent.keyDown(document.body, { key: 'Control' });
    expect(sent).toEqual([['gba', false]]);
    click('g');
    fireEvent.pointerDown(document.body);
    expect(sent).toHaveLength(2);
    click('b');
    unmount();
    expect(sent.at(-1)).toEqual(['a', false]);
    wait(1000);
    expect(sent).toHaveLength(3);
  });

  it('is one stop of Tab, with arrows, Space and Enter', () => {
    render(<Held />);
    expect(names.map(n => button(n).tabIndex)).toEqual([0, -1, -1, -1]);
    button('r').focus();
    fireEvent.keyDown(button('r'), { key: 'ArrowLeft' });
    expect(button('r')).toHaveFocus();
    fireEvent.keyDown(button('r'), { key: 'ArrowRight' });
    expect(button('g')).toHaveFocus();
    expect(button('g').tabIndex).toBe(0);
    // The browser's click of Space
    fireEvent.click(button('g'), { detail: 0 });
    expect(sent).toEqual([['rba', false]]);
    fireEvent.keyDown(button('g'), { key: 'Enter' });
    fireEvent.keyDown(button('g'), { key: 'Enter' });
    expect(sent.slice(1)).toEqual([
      ['g', false],
      ['rgba', false],
    ]);
  });
});

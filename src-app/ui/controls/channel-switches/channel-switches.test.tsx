import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { i18n } from '@i18n';
import type { ChannelSet } from '@shared/domain/channels';
import { ChannelSwitches } from './channel-switches';

/** Each change, `=` before one that took the place of the last */
const sent: string[] = [];
let replaces = true;

function Held({ start = 'rgba' as ChannelSet }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <ChannelSwitches
        value={value}
        label="Channels"
        onChange={v => {
          sent.push(v);
          setValue(v);
        }}
        onReplace={v => {
          if (!replaces) return false;
          sent.push(`=${v}`);
          setValue(v);
          return true;
        }}
      />
      <button onClick={() => setValue(start)}>Undo</button>
    </>
  );
}

const names = ['r', 'g', 'b', 'a'] as const;
type Name = (typeof names)[number];
const button = (name: Name) =>
  screen.getByRole('switch', { name: i18n.t(`controls.channels.${name}`) });
const on = () => names.filter(n => button(n).getAttribute('aria-checked') === 'true');

/** The events of a mouse click, the `nth` of its run */
function click(name: Name, nth = 1) {
  fireEvent.pointerDown(button(name));
  fireEvent.click(button(name), { detail: nth });
}

describe('ChannelSwitches', () => {
  beforeEach(() => {
    sent.length = 0;
    replaces = true;
  });

  it('changes at a click, without waiting for a second one', () => {
    render(<Held />);
    click('g');
    expect(sent).toEqual(['rba']);
    expect(on()).toEqual(['r', 'b', 'a']);
  });

  it('leaves one alone with a double click, in the place of its first click, and brings all back', () => {
    render(<Held />);
    click('b', 1);
    click('b', 2);
    expect(sent).toEqual(['rga', '=b']);
    click('b', 1);
    expect(on()).toEqual([]);
    click('b', 2);
    expect(sent.slice(2)).toEqual(['none', '=rgba']);
  });

  it('works a double click out from what was on before its first click', () => {
    render(<Held start="gb" />);
    click('r', 1);
    click('r', 2);
    expect(sent).toEqual(['rgb', '=r']);
    expect(on()).toEqual(['r']);
  });

  it('changes nothing more with the further clicks of a double click', () => {
    render(<Held />);
    for (const nth of [1, 2, 3, 4]) click('r', nth);
    expect(sent).toEqual(['gba', '=r']);
    // The next series counts again
    for (const nth of [1, 2, 3]) click('r', nth);
    expect(sent.slice(2)).toEqual(['none', '=rgba']);
    click('r', 1);
    expect(sent.at(-1)).toBe('gba');
  });

  it('counts two quick clicks on different switches as two', () => {
    render(<Held />);
    click('r', 1);
    click('g', 2);
    expect(sent).toEqual(['gba', 'ba']);
  });

  it('counts the second click as one of its own when something came between', () => {
    render(<Held />);
    click('r', 1);
    fireEvent.keyDown(document.body, { key: 'Control' });
    click('r', 2);
    expect(sent).toEqual(['gba', 'rgba']);
    // Undone by something that is neither a press nor a key here
    click('g', 1);
    fireEvent.click(screen.getByText('Undo'));
    click('g', 2);
    expect(sent.slice(2)).toEqual(['rba', 'rba']);
    // Another change was made since, on another node
    click('g', 1);
    replaces = false;
    click('g', 2);
    expect(sent.slice(4)).toEqual(['rgba', 'rba']);
  });

  it('takes no click of a series that began on something else', () => {
    render(<Held />);
    // Its first click was on a button that these switches took the place of
    click('a', 2);
    click('a', 3);
    expect(sent).toEqual([]);
    // The same with an earlier click here
    click('r', 1);
    fireEvent.pointerDown(document.body);
    click('r', 2);
    expect(sent).toEqual(['gba']);
    click('r', 1);
    expect(sent.at(-1)).toBe('rgba');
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
    expect(sent).toEqual(['rba']);
    fireEvent.keyDown(button('g'), { key: 'Enter' });
    fireEvent.keyDown(button('g'), { key: 'Enter' });
    expect(sent.slice(1)).toEqual(['g', 'rgba']);
  });
});

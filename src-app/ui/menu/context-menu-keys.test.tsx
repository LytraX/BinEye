/**
 * The shared menu's keys: opened from the keyboard it focuses its first item; the arrows, Home
 * and End move (disabled items passed over); Enter and Space activate; a submenu opens with
 * ArrowRight and closes with ArrowLeft; Escape and Tab close the menu, the focus back on the
 * trigger. Opened by the pointer, the focus stays where it was.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { ContextMenu } from './index';

function Harness({ onA, onC, onSub }: { onA: () => void; onC: () => void; onSub: () => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button onClick={e => setAnchor(e.currentTarget)}>Open</button>
      <ContextMenu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
        <ContextMenu.Item label="Alpha" onAction={onA} />
        <ContextMenu.Item label="Beta" disabled onAction={jest.fn()} />
        <ContextMenu.Item label="Gamma" checked={false} onAction={onC} />
        <ContextMenu.Item label="More">
          <ContextMenu.Item label="Deep" onAction={onSub} />
        </ContextMenu.Item>
      </ContextMenu>
    </>
  );
}

const item = (name: string) => screen.getByText(name).closest('[tabindex="-1"]') as HTMLElement;
/** The frames asked for: run after each key, once the menu has closed */
const frames: FrameRequestCallback[] = [];
const key = (k: string, opts: Partial<KeyboardEventInit> = {}) => {
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...opts });
  });
  act(() => frames.splice(0).forEach(cb => cb(0)));
};

/** Opens the menu as a key would: a keydown on the trigger, then its click (Enter on a button) */
function openByKeys() {
  const trigger = screen.getByText('Open');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  act(() => trigger.click());
  return trigger;
}

beforeEach(() => {
  frames.length = 0;
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => frames.push(cb));
});
afterEach(() => jest.restoreAllMocks());

it('gives the items the menu roles', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  openByKeys();
  expect(screen.getByRole('menu')).toBeTruthy();
  expect(item('Alpha').getAttribute('role')).toBe('menuitem');
  expect(item('Gamma').getAttribute('role')).toBe('menuitemcheckbox');
  expect(item('Gamma').getAttribute('aria-checked')).toBe('false');
  expect(item('Beta').getAttribute('aria-disabled')).toBe('true');
  expect(item('More').getAttribute('aria-haspopup')).toBe('menu');
  expect(item('More').getAttribute('aria-expanded')).toBe('false');
});

it('focuses the first item when opened from the keys, and moves past disabled items', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  openByKeys();
  expect(document.activeElement).toBe(item('Alpha'));
  key('ArrowDown');
  expect(document.activeElement).toBe(item('Gamma'));
  key('End');
  expect(document.activeElement).toBe(item('More'));
  key('ArrowDown');
  expect(document.activeElement).toBe(item('Alpha'));
  key('ArrowUp');
  expect(document.activeElement).toBe(item('More'));
  key('Home');
  expect(document.activeElement).toBe(item('Alpha'));
});

it('activates with Enter and Space, and gives the focus back to the trigger', () => {
  const onA = jest.fn();
  const onC = jest.fn();
  render(<Harness onA={onA} onC={onC} onSub={jest.fn()} />);
  const trigger = openByKeys();
  key('Enter');
  expect(onA).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  openByKeys();
  key('ArrowDown');
  key(' ');
  expect(onC).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(trigger);
});

it('opens a submenu with ArrowRight and closes it with ArrowLeft, the menu still open', () => {
  const onSub = jest.fn();
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={onSub} />);
  openByKeys();
  key('End');
  key('ArrowRight');
  expect(item('More').getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(item('Deep'));
  key('ArrowLeft');
  expect(screen.queryByText('Deep')).toBeNull();
  expect(document.activeElement).toBe(item('More'));
  key('Enter');
  key('Enter');
  expect(onSub).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('menu')).toBeNull();
});

it('closes with Escape or Tab, the focus back on the trigger', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  const trigger = openByKeys();
  key('Escape');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  openByKeys();
  key('Tab');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('leaves the focus where it was when opened by the pointer, and Escape still closes', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  const trigger = screen.getByText('Open');
  trigger.focus();
  fireEvent.pointerDown(trigger);
  act(() => trigger.click());
  expect(screen.getByRole('menu')).toBeTruthy();
  expect(document.activeElement).toBe(trigger);
  key('Escape');
  expect(screen.queryByRole('menu')).toBeNull();
});

it('takes the focus itself when opened from the keys with no enabled item', () => {
  function Disabled() {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    return (
      <>
        <button onClick={e => setAnchor(e.currentTarget)}>Open</button>
        <ContextMenu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
          <ContextMenu.Item label="Bypass" disabled onAction={jest.fn()} />
        </ContextMenu>
      </>
    );
  }
  render(<Disabled />);
  const trigger = openByKeys();
  expect(document.activeElement).toBe(screen.getByRole('menu'));
  key('Escape');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

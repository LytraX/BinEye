/**
 * The shared menu's keys: opened from the keyboard it focuses its first item; the arrows, Home
 * and End move (disabled items passed over); Enter and Space activate; a submenu opens with
 * ArrowRight and closes with ArrowLeft, and stays when the pointer leaves it; Escape and Tab close
 * the menu, the focus back on the trigger. Tab moves through a menu's own content. Opened by the
 * pointer, the focus stays where it was.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { ColourSwatches } from '@ui/controls/colour-swatches/colour-swatches';
import { documentUndo } from '@ui/controls/document-undo';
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

it.each(['click', 'Enter', ' '])('closes on a second trigger activation by %s', activation => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  const trigger = screen.getByText('Open');
  fireEvent.pointerDown(trigger);
  trigger.focus();
  fireEvent.click(trigger);
  expect(screen.getByRole('menu')).toBeInTheDocument();
  if (activation === 'click') fireEvent.click(trigger);
  else {
    key(activation);
    if (activation === ' ') fireEvent.keyUp(trigger, { key: activation });
  }
  expect(screen.queryByRole('menu')).toBeNull();
  expect(trigger).toHaveFocus();
  fireEvent.click(trigger);
  expect(screen.getByRole('menu')).toBeInTheDocument();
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

it('starts in the keys mode when opened from the keys: an item under a resting pointer looks plain', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  openByKeys();
  expect(screen.getByRole('menu')).toHaveAttribute('data-menu-input', 'keys');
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

/** A menu of its own content: buttons, the first focusing itself when it mounts */
function Content({ autoFocus, item }: { autoFocus: boolean; item?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button onClick={e => setAnchor(e.currentTarget)}>Open</button>
      <ContextMenu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
        {item ? <ContextMenu.Item label="Alpha" onAction={jest.fn()} /> : null}
        <ContextMenu.Surface>
          <button autoFocus={autoFocus}>One</button>
          <button>Two</button>
        </ContextMenu.Surface>
      </ContextMenu>
    </>
  );
}

it('leaves the focus in content that took it, and Tab moves in it until its last stop', () => {
  render(<Content autoFocus />);
  const trigger = openByKeys();
  expect(document.activeElement).toBe(screen.getByText('One'));
  key('Tab');
  expect(screen.getByRole('menu')).toBeTruthy();
  // The page moves the focus on Tab; the menu leaves it to it
  act(() => screen.getByText('Two').focus());
  key('Tab', { shiftKey: true });
  expect(screen.getByRole('menu')).toBeTruthy();
  key('Tab');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('enters its content with Tab from the menu itself, when it has no item', () => {
  render(<Content autoFocus={false} />);
  openByKeys();
  expect(document.activeElement).toBe(screen.getByRole('menu'));
  key('Tab');
  expect(document.activeElement).toBe(screen.getByText('One'));
  act(() => screen.getByRole('menu').focus());
  key('Tab', { shiftKey: true });
  expect(document.activeElement).toBe(screen.getByText('Two'));
  key('Escape');
  expect(screen.queryByRole('menu')).toBeNull();
});

it('stops once at a row of choices, at the chosen one, and moves in it with the side arrows', () => {
  const [onPick, onEnd] = [jest.fn(), jest.fn()];
  const swatches = ['a', 'b', 'c'].map(value => ({ value, colour: '#123456', hint: value }));
  function WithRow({ disabled = false }) {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    return (
      <>
        <button onClick={e => setAnchor(e.currentTarget)}>Open</button>
        <ContextMenu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
          <ContextMenu.Item label="Alpha" onAction={jest.fn()} />
          <ContextMenu.Surface>
            <ColourSwatches
              {...{ swatches, disabled }}
              current="b"
              inMenu
              onPick={value => {
                setAnchor(null);
                onPick(value);
              }}
            />
          </ContextMenu.Surface>
          <ContextMenu.Item label="Omega" onAction={onEnd} />
        </ContextMenu>
      </>
    );
  }
  const { rerender } = render(<WithRow />);
  openByKeys();
  const at = () => document.activeElement?.getAttribute('aria-label') ?? null;
  key('ArrowDown');
  expect([at(), document.activeElement?.getAttribute('aria-checked')]).toEqual(['b', 'true']);
  key('ArrowRight');
  expect(at()).toBe('c');
  key('ArrowRight');
  expect(at()).toBe('a');
  key('ArrowDown');
  expect(document.activeElement).toBe(item('Omega'));
  key('ArrowUp');
  key('ArrowLeft');
  expect(at()).toBe('a');
  key('ArrowUp');
  expect(document.activeElement).toBe(item('Alpha'));
  key('ArrowDown');
  key('ArrowRight');
  key('Enter');
  expect(onPick.mock.calls).toEqual([['c']]);
  expect(screen.queryByRole('menu')).toBeNull();
  // Disabled, the row is passed over
  rerender(<WithRow disabled />);
  openByKeys();
  key('ArrowDown');
  expect(document.activeElement).toBe(item('Omega'));
  key('Tab');
  expect(screen.queryByRole('menu')).toBeNull();
});

it('counts only the stops Tab reaches: a negative tabindex is passed over', () => {
  function Skipping() {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    return (
      <>
        <button onClick={e => setAnchor(e.currentTarget)}>Open</button>
        <ContextMenu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
          <ContextMenu.Surface>
            {/* A segmented control's unselected option, a number field's step button */}
            <button tabIndex={-1}>Unselected</button>
            <span tabIndex={-1}>Step</span>
            <button autoFocus>Selected</button>
          </ContextMenu.Surface>
        </ContextMenu>
      </>
    );
  }
  render(<Skipping />);
  const trigger = openByKeys();
  expect(document.activeElement).toBe(screen.getByText('Selected'));
  // The only stop: Shift+Tab leaves the menu, so it closes
  key('Tab', { shiftKey: true });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('keeps a submenu the keys opened when the pointer leaves its item, until the keys close it', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  openByKeys();
  key('End');
  key('ArrowRight');
  fireEvent.mouseLeave(item('More'));
  expect(item('More').getAttribute('aria-expanded')).toBe('true');
  expect(document.activeElement).toBe(item('Deep'));
  key('ArrowLeft');
  expect(item('More').getAttribute('aria-expanded')).toBe('false');
  // Opened by the pointer, it closes when the pointer leaves
  fireEvent.mouseEnter(item('More'));
  expect(item('More').getAttribute('aria-expanded')).toBe('true');
  fireEvent.mouseLeave(item('More'));
  expect(item('More').getAttribute('aria-expanded')).toBe('false');
});

it('closes a submenu the keys opened on a press elsewhere in the menu', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  openByKeys();
  key('End');
  key('ArrowRight');
  fireEvent.mouseDown(item('Deep'));
  expect(item('More').getAttribute('aria-expanded')).toBe('true');
  fireEvent.mouseDown(screen.getAllByRole('menu')[0]);
  expect(item('More').getAttribute('aria-expanded')).toBe('false');
});

it('lets the latest input choose the item that looks chosen, the focus following the pointer', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  openByKeys();
  const menu = screen.getAllByRole('menu')[0];
  key('ArrowDown');
  expect(menu.dataset.menuInput).toBe('keys');
  fireEvent.mouseMove(item('Alpha'));
  fireEvent.mouseEnter(item('Alpha'));
  expect(menu.dataset.menuInput).toBe('pointer');
  expect(document.activeElement).toBe(item('Alpha'));
  // A disabled item under the pointer leaves the focus where it is
  fireEvent.mouseEnter(item('Beta'));
  expect(document.activeElement).toBe(item('Alpha'));
  key('ArrowDown');
  expect(menu.dataset.menuInput).toBe('keys');
  expect(document.activeElement).toBe(item('Gamma'));
});

it('takes the keys into a menu the pointer opened: Down on its first item, Up on its last', () => {
  render(<Harness onA={jest.fn()} onC={jest.fn()} onSub={jest.fn()} />);
  const trigger = screen.getByText('Open');
  trigger.focus();
  fireEvent.pointerDown(trigger);
  act(() => trigger.click());
  expect(document.activeElement).toBe(trigger);
  key('ArrowDown');
  expect(document.activeElement).toBe(item('Alpha'));
  act(() => trigger.focus());
  key('ArrowUp');
  expect(document.activeElement).toBe(item('More'));
});

it('leaves undo to the page from a field with nothing typed, and no other key', () => {
  const Fields = () => {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    return (
      <>
        <button onClick={e => setAnchor(e.currentTarget)}>Open</button>
        <ContextMenu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
          <ContextMenu.Surface>
            <input aria-label="rest" {...documentUndo(false)} />
            <input aria-label="typed" {...documentUndo(true)} />
          </ContextMenu.Surface>
        </ContextMenu>
      </>
    );
  };
  render(<Fields />);
  fireEvent.click(screen.getByText('Open'));
  const page = jest.fn();
  window.addEventListener('keydown', page);
  const undo = { key: 'z', code: 'KeyZ', ctrlKey: true };
  fireEvent.keyDown(screen.getByLabelText('typed'), undo);
  fireEvent.keyDown(screen.getByLabelText('rest'), { key: 'a', code: 'KeyA', ctrlKey: true });
  expect(page).not.toHaveBeenCalled();
  fireEvent.keyDown(screen.getByLabelText('rest'), undo);
  fireEvent.keyDown(screen.getByLabelText('rest'), { ...undo, shiftKey: true, key: 'Z' });
  expect(page).toHaveBeenCalledTimes(2);
  window.removeEventListener('keydown', page);
});

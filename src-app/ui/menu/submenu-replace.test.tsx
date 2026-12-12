/**
 * An open submenu is placed again when the window resizes or its own size changes (its content
 * widened after it opened), and no longer once it has closed.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { ContextMenu } from './index';
import { placeSubmenu } from './submenu-place';

jest.mock('./submenu-place', () => ({
  ...jest.requireActual('./submenu-place'),
  placeSubmenu: jest.fn(),
}));
const placed = placeSubmenu as jest.Mock;

const observers: { callback: () => void; targets: Element[]; on: boolean }[] = [];

beforeAll(() => {
  window.ResizeObserver = class {
    entry: { callback: () => void; targets: Element[]; on: boolean };
    constructor(callback: () => void) {
      this.entry = { callback, targets: [], on: true };
      observers.push(this.entry);
    }
    observe = (el: Element) => this.entry.targets.push(el);
    unobserve = () => undefined;
    disconnect = () => {
      this.entry.on = false;
    };
  } as unknown as typeof ResizeObserver;
});

function Harness() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button onClick={e => setAnchor(e.currentTarget)}>Open</button>
      <ContextMenu open={!!anchor} anchorEl={anchor} onClose={() => setAnchor(null)}>
        <ContextMenu.Item label="Alpha" onAction={jest.fn()} />
        <ContextMenu.Item label="More">
          <ContextMenu.Item label="Deep" onAction={jest.fn()} />
        </ContextMenu.Item>
      </ContextMenu>
    </>
  );
}

const item = (name: string) => screen.getByText(name).closest('[tabindex="-1"]') as HTMLElement;
const key = (k: string) =>
  act(() => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: k });
  });

beforeEach(() => {
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
    cb(0);
    return 0;
  });
});
afterEach(() => jest.restoreAllMocks());

it('places an open submenu again on a window resize and on a change of its own size', () => {
  render(<Harness />);
  const trigger = screen.getByText('Open');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  act(() => trigger.click());
  key('End');
  placed.mockClear();
  key('ArrowRight');
  expect(item('More').getAttribute('aria-expanded')).toBe('true');
  expect(placed).toHaveBeenCalledTimes(1);
  const submenu = placed.mock.calls[0][0] as HTMLElement;
  expect(submenu.contains(item('Deep'))).toBe(true);

  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  expect(placed).toHaveBeenCalledTimes(2);

  const watching = observers.filter(o => o.on && o.targets.includes(submenu));
  expect(watching).toHaveLength(1);
  act(() => watching[0].callback());
  expect(placed).toHaveBeenCalledTimes(3);

  // Closed: neither moves it any more
  key('ArrowLeft');
  expect(screen.queryByText('Deep')).toBeNull();
  act(() => {
    window.dispatchEvent(new Event('resize'));
  });
  expect(placed).toHaveBeenCalledTimes(3);
  expect(watching[0].on).toBe(false);
});

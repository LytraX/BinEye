/**
 * Space and the canvas's pan: with the pointer over the canvas, Space pans whatever control
 * outside it has the focus, and the control hears neither key; with the pointer elsewhere, Space is
 * the focused control's; typing targets and open menus keep it. A pan ends on Space's keyup wherever
 * the focus went while it was held.
 */
import { useRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { useSpacePan } from './use-space-pan';

const changes: boolean[] = [];
const heard: string[] = [];

function Harness() {
  const ref = useRef<HTMLDivElement>(null);
  useSpacePan(ref, pressed => changes.push(pressed));
  const hear = (e: React.KeyboardEvent) => heard.push(`${e.type} ${e.currentTarget.textContent}`);
  return (
    <>
      <button onKeyDown={hear} onKeyUp={hear}>
        Toggle
      </button>
      <div data-picker-entry="add" tabIndex={-1} onKeyDown={hear} onKeyUp={hear}>
        Add
      </div>
      <input aria-label="Name" />
      <div role="menu">
        <div role="menuitem" tabIndex={-1} onKeyDown={hear}>
          Item
        </div>
      </div>
      <div ref={ref} data-testid="canvas">
        <input aria-label="Edit box" />
        <button role="switch" aria-checked>
          Red
        </button>
      </div>
    </>
  );
}

const space = (type: 'keyDown' | 'keyUp', target: Element) => {
  const event = new KeyboardEvent(type === 'keyDown' ? 'keydown' : 'keyup', {
    key: ' ',
    code: 'Space',
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  changes.length = 0;
  heard.length = 0;
});

it.each([
  ['control', 'Toggle'],
  ['row of the operations sidebar', 'Add'],
])('pans with the pointer over the canvas, and the focused %s hears neither key', (_, name) => {
  render(<Harness />);
  const toggle = screen.getByText(name);
  toggle.focus();
  fireEvent.pointerOver(screen.getByTestId('canvas'));
  expect(space('keyDown', toggle)).toBe(true);
  // Held: the repeats keep the one pan
  expect(space('keyDown', toggle)).toBe(true);
  expect(changes).toEqual([true]);
  expect(space('keyUp', toggle)).toBe(true);
  expect(changes).toEqual([true, false]);
  expect(heard).toEqual([]);
});

it('leaves Space to the focused control with the pointer off the canvas', () => {
  render(<Harness />);
  const toggle = screen.getByText('Toggle');
  toggle.focus();
  fireEvent.pointerOver(screen.getByTestId('canvas'));
  fireEvent.pointerLeave(screen.getByTestId('canvas'));
  expect(space('keyDown', toggle)).toBe(false);
  expect(space('keyUp', toggle)).toBe(false);
  expect(changes).toEqual([]);
  expect(heard).toEqual(['keydown Toggle', 'keyup Toggle']);
});

it('leaves Space to typing targets, in the canvas and outside it, and to an open menu', () => {
  render(<Harness />);
  fireEvent.pointerOver(screen.getByTestId('canvas'));
  for (const name of ['Edit box', 'Name']) {
    const box = screen.getByLabelText(name);
    box.focus();
    expect(space('keyDown', box)).toBe(false);
    expect(space('keyUp', box)).toBe(false);
  }
  const item = screen.getByText('Item');
  expect(space('keyDown', item)).toBe(false);
  expect(changes).toEqual([]);
  expect(heard).toEqual(['keydown Item']);
});

it('leaves Space to a switch on a node that was reached with the keys', () => {
  render(<Harness />);
  const button = screen.getByText('Red');
  const visible = jest.spyOn(button, 'matches');
  fireEvent.pointerOver(screen.getByTestId('canvas'));
  visible.mockReturnValue(true);
  expect(space('keyDown', button)).toBe(false);
  expect(space('keyUp', button)).toBe(false);
  expect(changes).toEqual([]);
  // Pressed with the pointer
  visible.mockReturnValue(false);
  expect(space('keyDown', button)).toBe(true);
  expect(space('keyUp', button)).toBe(true);
  expect(changes).toEqual([true, false]);
});

it('pans from anywhere else, the pointer anywhere', () => {
  render(<Harness />);
  expect(space('keyDown', document.body)).toBe(true);
  expect(space('keyUp', document.body)).toBe(true);
  expect(changes).toEqual([true, false]);
});

it('ends the pan on the keyup when the focus moved to a control outside while Space was held', () => {
  render(<Harness />);
  fireEvent.pointerOver(screen.getByTestId('canvas'));
  expect(space('keyDown', document.body)).toBe(true);
  // The pointer leaves and the focus goes to a control outside, Space still held
  fireEvent.pointerLeave(screen.getByTestId('canvas'));
  const toggle = screen.getByText('Toggle');
  toggle.focus();
  expect(space('keyUp', toggle)).toBe(true);
  expect(changes).toEqual([true, false]);
  expect(heard).toEqual([]);
});

it('ends a pan the window lost the keyup of', () => {
  render(<Harness />);
  space('keyDown', document.body);
  fireEvent.blur(window);
  expect(changes).toEqual([true, false]);
});

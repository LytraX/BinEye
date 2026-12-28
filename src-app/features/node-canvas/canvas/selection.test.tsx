/** What a press on a sheet does to its selection, over a store of the test's own */
import { fireEvent, render, screen } from '@testing-library/react';
import { createPortal } from 'react-dom';
import {
  broughtToFront,
  onlySelected,
  selectionAfterStep,
  selectionLeft,
  selectionWith,
  selectedByPress,
  selectOnPress,
  takeFocus,
} from './selection';

let selected: string[];
let spacePressed: boolean;
let frame: string | null;

const store = () => ({
  selected,
  spacePressed,
  select(id: string, add: boolean) {
    selected = selectionWith(selected, id, add);
  },
  selectFrame(id: string) {
    selected = [];
    frame = id;
  },
  clearSelection() {
    selected = [];
    frame = null;
  },
});

function Sheet() {
  return (
    <main>
      <button role="tab">Tab</button>
      <input aria-label="Name" />
      <aside data-side-panel>
        <input aria-label="Search" />
      </aside>
      <div
        onPointerDownCapture={e => {
          takeFocus(e.target);
          selectOnPress(e, store());
        }}
      >
        <button>View</button>
        <div data-node-canvas-container data-testid="canvas">
          <div data-node-canvas-frame="f1">
            <div data-testid="title" />
          </div>
          {['a', 'b', 'c'].map(id => (
            <div key={id} data-node-canvas-node={id} data-testid={id}>
              <input aria-label={`Field ${id}`} />
              <canvas
                aria-label={`Bits ${id}`}
                onPointerDown={e => {
                  e.stopPropagation();
                  e.preventDefault();
                }}
              />
              <div data-junction-knob="in" data-testid={`Knob ${id}`} />
            </div>
          ))}
          <div data-canvas-notice>
            <button>Try again</button>
          </div>
        </div>
        {createPortal(<p>Menu</p>, document.body)}
      </div>
    </main>
  );
}

const press = (element: HTMLElement, options = {}) => fireEvent.pointerDown(element, options);
const node = (id: string) => screen.getByTestId(id);

beforeAll(() => {
  // jsdom has none, and its plain event carries no button nor key
  window.PointerEvent ??= MouseEvent as unknown as typeof PointerEvent;
});
beforeEach(() => {
  selected = [];
  spacePressed = false;
  render(<Sheet />);
});

it('a click selects a node alone; Shift, Ctrl or Cmd adds it or takes it away', () => {
  press(node('a'));
  press(node('b'));
  expect(selected).toEqual(['b']);
  press(node('a'), { shiftKey: true });
  press(node('c'), { ctrlKey: true });
  expect(selected).toEqual(['b', 'a', 'c']);
  press(node('b'), { metaKey: true });
  expect(selected).toEqual(['a', 'c']);
  press(node('c'));
  expect(selected).toEqual(['c']);
});

it('a right-click keeps the selection of a selected node, and selects another alone', () => {
  selected = ['a', 'b'];
  press(node('b'), { button: 2 });
  expect(selected).toEqual(['a', 'b']);
  press(node('c'), { button: 2 });
  expect(selected).toEqual(['c']);
});

it('the empty canvas clears it with the first button alone, and a pan with Space keeps it', () => {
  selected = ['a'];
  const canvas = screen.getByTestId('canvas');
  press(canvas, { button: 2 });
  press(canvas, { button: 1 });
  spacePressed = true;
  press(canvas);
  press(node('b'));
  expect(selected).toEqual(['a']);
  spacePressed = false;
  press(canvas);
  expect(selected).toEqual([]);
});

it('a press on a frame’s title selects the frame alone, whatever key is held', () => {
  const title = screen.getByTestId('title');
  for (const options of [{}, { button: 2 }, { shiftKey: true }, { ctrlKey: true }]) {
    selected = ['a'];
    frame = null;
    press(title, options);
    expect([selected, frame]).toEqual([[], 'f1']);
  }
  frame = null;
  spacePressed = true;
  press(title);
  expect(frame).toBeNull();
});

it('a field of a selected node keeps the selection, Shift held or not; another’s selects it', () => {
  selected = ['a', 'b'];
  press(screen.getByLabelText('Field a'));
  press(screen.getByLabelText('Field a'), { shiftKey: true });
  expect(selected).toEqual(['a', 'b']);
  press(screen.getByLabelText('Field c'));
  expect(selected).toEqual(['c']);
});

it('a control that keeps its press to itself selects its node too, Shift adding it', () => {
  selected = ['a'];
  press(screen.getByLabelText('Bits b'));
  expect(selected).toEqual(['b']);
  press(screen.getByLabelText('Bits c'), { shiftKey: true });
  expect(selected).toEqual(['b', 'c']);
});

it('a direction handle’s Shift is its own: it takes no node out of the selection and adds none', () => {
  selected = ['a', 'b'];
  press(screen.getByTestId('Knob a'), { shiftKey: true });
  expect(selected).toEqual(['a', 'b']);
  press(screen.getByTestId('Knob c'), { shiftKey: true });
  expect(selected).toEqual(['c']);
});

it('a press on a notice over the canvas keeps the selection', () => {
  selected = ['a', 'b'];
  press(screen.getByText('Try again'));
  expect(selected).toEqual(['a', 'b']);
});

it('a press beside the canvas or in a menu is none on the sheet', () => {
  selected = ['a'];
  press(screen.getByText('View'));
  press(screen.getByText('Menu'));
  expect(selected).toEqual(['a']);
});

it('a press on the canvas lets go of a tab’s focus and a side panel’s, not of a field’s', () => {
  const canvas = screen.getByTestId('canvas');
  for (const [held, kept] of [
    [screen.getByRole('tab'), false],
    [screen.getByLabelText('Search'), false],
    [screen.getByLabelText('Name'), true],
    [screen.getByLabelText('Field a'), true],
  ] as const) {
    held.focus();
    press(screen.getByText('View'));
    expect(held).toHaveFocus();
    press(canvas);
    expect(document.activeElement === held).toBe(kept);
  }
});

it('keeps the same array where nothing changes', () => {
  const now = ['a'];
  expect(selectionWith(now, 'a', false)).toBe(now);
  expect(selectionLeft(now, () => true)).toBe(now);
  expect(selectionLeft(['a', 'b'], id => id === 'b')).toEqual(['b']);
});

it('a step selects what comes back and what it edited, and nothing when it only takes away', () => {
  const step = { added: ['a'], removed: [], edited: ['c'] };
  expect(selectionAfterStep(step)).toEqual({ undo: [], redo: ['a', 'c'] });
  expect(selectionAfterStep({ ...step, removed: ['b'] })).toEqual({
    undo: ['b', 'c'],
    redo: ['a', 'c'],
  });
  expect(selectionAfterStep({ ...step, added: [] })).toEqual({ undo: ['c'], redo: ['c'] });
});

it('one node selected is the only one, two are none', () => {
  const nodes = [{ id: 'a' }, { id: 'b' }];
  expect(onlySelected(['b'], nodes)).toBe(nodes[1]);
  expect(onlySelected(['a', 'b'], nodes)).toBeUndefined();
  expect(onlySelected([], nodes)).toBeUndefined();
});

it('nodes brought to the front keep their order among themselves, and so do the others', () => {
  const order = ['a', 'b', 'c', 'd'];
  expect(broughtToFront(order, ['c', 'a'])).toEqual(['b', 'd', 'a', 'c']);
  expect(broughtToFront(order, ['d', 'c'])).toBe(order);
});

it('tells the node that a press selected from one that was selected before', () => {
  press(node('a'));
  expect([selectedByPress('a'), selectedByPress('b')]).toEqual([true, false]);
  press(node('a'));
  expect(selectedByPress('a')).toBe(false);
  press(node('b'), { shiftKey: true });
  expect(selectedByPress('b')).toBe(true);
  press(screen.getByTestId('canvas'));
  expect(selectedByPress('b')).toBe(false);
});

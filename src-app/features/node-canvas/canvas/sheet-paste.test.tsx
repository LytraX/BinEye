/** When Ctrl+V is the sheet's, and when what is pasted belongs to what the user is in */
import { useRef, useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Popover } from '@ui/popover/popover';
import { TabStrip } from '@ui/tab-strip';
import { useSheetPaste } from './sheet-paste';
import { setUpPage } from './several-nodes-test-utils';

const onPaste = jest.fn(() => true);
let show: (more: { popover?: boolean; behind?: boolean }) => void;

function Page() {
  const canvas = useRef<HTMLDivElement>(null);
  const [{ popover = false, behind = false }, setMore] = useState<Parameters<typeof show>[0]>({});
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  show = more => act(() => setMore(more));
  useSheetPaste(canvas, onPaste);
  return (
    <main>
      <TabStrip
        tabs={['One', 'Two'].map(title => ({ id: title, title }))}
        activeId="One"
        onActivate={() => undefined}
        onClose={() => undefined}
        closable
        closeLabel="Close"
        label="Sheets"
      />
      <button ref={setAnchor}>Beside</button>
      <div data-side-panel="ops" data-picker-list-wrap>
        <input aria-label="Search" />
        <div role="listitem" tabIndex={-1}>
          Entry
        </div>
      </div>
      <div data-side-panel="monitors">
        <div tabIndex={0} aria-label="Shown value" />
        <p>Its text</p>
      </div>
      <div style={{ visibility: behind ? 'hidden' : undefined }}>
        <div ref={canvas} data-node-canvas-container data-testid="canvas">
          <div data-node-canvas-node="a" data-testid="node" tabIndex={-1}>
            <input aria-label="Text" />
            <textarea aria-label="Lines" />
            <div contentEditable suppressContentEditableWarning aria-label="Rich" />
            <select aria-label="Choice" />
            <input type="checkbox" aria-label="Switch" />
            <button>In the node</button>
            <div tabIndex={0} aria-label="Left editor" />
            <div tabIndex={0} role="tree" aria-label="View" />
            <i>Plain</i>
          </div>
        </div>
      </div>
      <Popover open={popover} anchorEl={anchor} onDismiss={() => undefined}>
        <p>Open</p>
      </Popover>
    </main>
  );
}

const canvas = () => screen.getByTestId('canvas');

/** A press, the focus it moves and its release */
function click(element: Element) {
  fireEvent.pointerDown(element);
  act(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    element.closest<HTMLElement>('[tabindex], input, textarea, select, button')?.focus();
  });
  fireEvent.pointerUp(element);
}

/** Ctrl+V as the browser gives it: whether the sheet took it, and at what place */
function paste(target: Element = document.activeElement ?? document.body) {
  onPaste.mockClear();
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { files: [] } });
  fireEvent(target, event);
  expect(event.defaultPrevented).toBe(onPaste.mock.calls.length > 0);
  return onPaste.mock.calls.length > 0;
}

/** Whether WebKit is told that the page takes a paste here */
function takesBefore() {
  const event = new Event('beforepaste', { bubbles: true, cancelable: true });
  fireEvent(document.activeElement ?? document.body, event);
  return event.defaultPrevented;
}

beforeAll(setUpPage);
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  // jsdom lays nothing out
  document.elementFromPoint = (x: number) => (x < 100 ? canvas() : document.body);
  render(<Page />);
});

it('is the sheet’s before anything is pressed', () => {
  expect(paste()).toBe(true);
  expect(takesBefore()).toBe(true);
});

it.each([
  ['the empty canvas', () => canvas()],
  ['a node', () => screen.getByTestId('node')],
  ['a node’s text', () => screen.getByText('Plain')],
  ['a node’s button', () => screen.getByText('In the node')],
  ['a checkbox', () => screen.getByLabelText('Switch')],
  ['a sheet’s tab', () => screen.getByRole('tab', { name: /One/ })],
  ['a button beside the sheet', () => screen.getByText('Beside')],
  ['an entry of the operations', () => screen.getByText('Entry')],
  ['a side panel', () => screen.getByText('Its text')],
])('is the sheet’s after a press on %s', (_, element) => {
  click(element());
  expect(paste()).toBe(true);
  expect(takesBefore()).toBe(true);
});

it.each(['Text', 'Lines', 'Rich', 'Choice', 'Search', 'Left editor', 'View', 'Shown value'])(
  'stays with %s, and is the sheet’s again once the sheet is pressed',
  label => {
    const element = screen.getByLabelText(label);
    // jsdom knows no editable text
    if (label === 'Rich') {
      element.tabIndex = 0;
      Object.defineProperty(element, 'isContentEditable', { value: true });
    }
    click(element);
    expect(paste()).toBe(false);
    expect(takesBefore()).toBe(false);
    click(canvas());
    expect(paste()).toBe(true);
  }
);

it('is the sheet’s after a press on it that left the focus in the operations’ search', () => {
  const search = screen.getByLabelText<HTMLInputElement>('Search');
  const pressNode = () => {
    fireEvent.pointerDown(screen.getByTestId('node'));
    fireEvent.pointerUp(screen.getByTestId('node'));
  };
  click(search);
  pressNode();
  expect(search).toHaveFocus();
  // Another window is gone to for something to copy, and the focus comes back
  act(() => {
    fireEvent.blur(window);
    fireEvent.focusIn(search);
    fireEvent.focusIn(search);
  });
  fireEvent.keyDown(search, { key: 'Control', ctrlKey: true });
  expect(takesBefore()).toBe(true);
  expect(paste()).toBe(true);
  // Typed in again, by a press or without one
  pressNode();
  fireEvent.keyDown(search, { key: 'a', ctrlKey: true });
  expect(paste()).toBe(false);
  pressNode();
  click(search);
  expect(paste()).toBe(false);
  // Or by a shortcut that goes there
  pressNode();
  act(() => {
    fireEvent.keyDown(search, { key: 'k', ctrlKey: true });
    search.blur();
    search.focus();
  });
  expect(paste()).toBe(false);
});

it('is the sheet’s once a field is left and nothing has the focus', () => {
  click(screen.getByLabelText('Text'));
  act(() => (document.activeElement as HTMLElement).blur());
  expect(paste()).toBe(true);
});

it('isn’t the sheet’s with something open over it, or with another page shown', () => {
  show({ popover: true });
  expect(paste()).toBe(false);
  show({ behind: true });
  expect(paste()).toBe(false);
  show({});
  expect(paste()).toBe(true);
});

it('does nothing while a button is held, nor for the middle button of Linux', () => {
  fireEvent.pointerDown(canvas(), { button: 0 });
  expect(paste()).toBe(false);
  fireEvent.pointerUp(canvas(), { button: 0 });
  expect(paste()).toBe(true);
  jest.useFakeTimers();
  fireEvent.pointerDown(canvas(), { button: 1 });
  fireEvent.pointerUp(canvas(), { button: 1 });
  expect(paste()).toBe(false);
  jest.runAllTimers();
  jest.useRealTimers();
  expect(paste()).toBe(true);
});

it('leaves a paste that another took', () => {
  const take = (e: Event) => e.preventDefault();
  document.body.addEventListener('paste', take);
  onPaste.mockClear();
  fireEvent.paste(document.body, { clipboardData: { files: [] } });
  document.body.removeEventListener('paste', take);
  expect(onPaste).not.toHaveBeenCalled();
});

it('keeps the key held down from pasting again and again, on the sheet alone', () => {
  const held = () => fireEvent.keyDown(document.activeElement ?? document.body, repeated);
  const repeated = { key: 'v', code: 'KeyV', ctrlKey: true, repeat: true };
  expect(held()).toBe(false);
  click(screen.getByLabelText('Text'));
  expect(held()).toBe(true);
});

it('says where the pointer is over the sheet, and nothing when it’s elsewhere', () => {
  const place = () => {
    paste();
    return (onPaste.mock.calls as unknown[][])[0][1];
  };
  expect(place()).toBeNull();
  fireEvent.pointerMove(canvas(), { clientX: 30, clientY: 40 });
  expect(place()).toEqual({ x: 30, y: 40 });
  fireEvent.pointerMove(document.body, { clientX: 300, clientY: 40 });
  expect(place()).toBeNull();
  fireEvent.pointerMove(canvas(), { clientX: 30, clientY: 40 });
  fireEvent.pointerLeave(document.documentElement);
  expect(place()).toBeNull();
});

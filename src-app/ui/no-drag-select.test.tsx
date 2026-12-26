import { fireEvent, render, screen } from '@testing-library/react';
import { addOwnerWindow } from '@ui/owner-window';
import { noDragSelect } from './no-drag-select';

let stop: () => void;
/** jsdom draws nothing: what is where, by x, and the place of each text */
let drawn: Record<number, Element>;
let line: DOMRect;
beforeEach(() => {
  drawn = {};
  line = new DOMRect(20, 0, 0, 10);
  document.elementFromPoint = x => drawn[x] ?? null;
  Range.prototype.getClientRects = () => [line] as unknown as DOMRectList;
  stop = noDragSelect();
});
afterEach(() => {
  stop();
  document.body.replaceChildren();
});

/** Whether the browser may do its own part: select from where the pointer is now, or drag */
const may = (type: 'selectstart' | 'dragstart', at: Node) =>
  at.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
const release = () => fireEvent.mouseUp(document.body, { buttons: 0 });

function page() {
  render(
    <>
      <div style={{ userSelect: 'none' }}>
        A tab
        <div draggable="true" style={{ userSelect: 'none' }}>
          A row
        </div>
      </div>
      <p>Words of a page</p>
      <div data-node-canvas-container="" data-testid="sheet">
        <div data-testid="border">
          <span>Its value</span>
          <button>Copy</button>
          <textarea aria-label="Lines" />
          <article data-selects-text="" data-testid="report" />
        </div>
      </div>
    </>
  );
  return document.querySelector('p') as Element;
}

it('refuses to select over the page, whatever the pointer reached, until the release', () => {
  const words = page();
  for (const pressed of [screen.getByText('A tab'), screen.getByTestId('border')]) {
    fireEvent.mouseDown(pressed);
    expect(may('selectstart', words)).toBe(false);
    fireEvent.mouseMove(words, { buttons: 1 });
    expect(may('selectstart', words)).toBe(false);
    release();
    expect(may('selectstart', words)).toBe(true);
  }
});

it('ends with a release that nobody told', () => {
  const words = page();
  fireEvent.mouseDown(screen.getByText('A tab'));
  fireEvent.mouseMove(words, { buttons: 0 });
  expect(may('selectstart', words)).toBe(true);
});

it('selects nothing from a border in WebKit, whose value for what says nothing is `text`', () => {
  const words = page();
  const style = { getPropertyValue: () => 'text' } as unknown as CSSStyleDeclaration;
  const computed = jest.spyOn(window, 'getComputedStyle').mockReturnValue(style);
  fireEvent.mouseDown(screen.getByTestId('border'));
  computed.mockRestore();
  expect(may('selectstart', words)).toBe(false);
});

it('lets a text, a field and a text to read be selected', () => {
  const words = page();
  const texts = [
    words,
    screen.getByText('Its value'),
    screen.getByLabelText('Lines'),
    screen.getByTestId('report'),
  ];
  for (const pressed of texts) {
    fireEvent.mouseDown(pressed);
    expect(may('selectstart', pressed)).toBe(true);
    release();
  }
});

it('takes a press close beside a text for one on it, and not beside a button', () => {
  const words = page();
  const border = screen.getByTestId('border');
  const mayFrom = (x: number) => {
    fireEvent.mouseDown(border, { clientX: x });
    const answer = may('selectstart', words);
    release();
    return answer;
  };
  drawn = { 20: screen.getByText('Its value') };
  expect(mayFrom(16)).toBe(true);
  expect(mayFrom(28)).toBe(true);
  expect(mayFrom(40)).toBe(false);
  // In the middle of a wide element
  line = new DOMRect(100, 0, 40, 10);
  expect(mayFrom(16)).toBe(false);
  // On the line below it
  line = new DOMRect(20, -10, 40, 10);
  expect(mayFrom(16)).toBe(false);

  line = new DOMRect(20, 0, 40, 10);
  screen.getByText('Its value').style.userSelect = 'none';
  expect(mayFrom(16)).toBe(false);
  drawn = { 20: screen.getByText('Copy') };
  expect(mayFrom(16)).toBe(false);
  // Another element's
  drawn = { 20: words };
  expect(mayFrom(16)).toBe(false);
});

it('drags no selected text from a tab, and lets what is meant to be dragged go', () => {
  const words = page();
  const heard = jest.fn();
  window.addEventListener('dragstart', heard);
  fireEvent.mouseDown(screen.getByText('A tab'));
  expect(may('dragstart', words.firstChild as Node)).toBe(false);
  // The app's own drag ends at a native one
  expect(heard).not.toHaveBeenCalled();
  release();
  fireEvent.mouseDown(screen.getByText('A row'));
  expect(may('dragstart', screen.getByText('A row'))).toBe(true);
  window.removeEventListener('dragstart', heard);
});

it('clears what was selected at a press on the sheet, and keeps it for a button', () => {
  const words = page();
  const selected = () => {
    getSelection()?.selectAllChildren(words);
    return getSelection()?.toString();
  };
  // What pans the sheet refuses the browser's own part of the press
  screen.getByTestId('sheet').addEventListener('mousedown', e => e.preventDefault());
  expect(selected()).toBe('Words of a page');
  fireEvent.mouseDown(screen.getByText('Copy'));
  release();
  expect(getSelection()?.toString()).toBe('Words of a page');
  fireEvent.mouseDown(screen.getByTestId('sheet'));
  expect(getSelection()?.toString()).toBe('');
});

it('works in the windows that are drawn into', () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const win = frame.contentWindow as Window;
  const close = addOwnerWindow(win);
  const tab = win.document.body.appendChild(win.document.createElement('div'));
  tab.style.userSelect = 'none';
  fireEvent.mouseDown(tab);
  expect(may('selectstart', win.document.body)).toBe(false);
  close();
});

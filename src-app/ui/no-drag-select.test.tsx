import { fireEvent, render, screen } from '@testing-library/react';
import { addOwnerWindow } from '@ui/owner-window';
import { noDragSelect } from './no-drag-select';

let stop: () => void;
beforeEach(() => {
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

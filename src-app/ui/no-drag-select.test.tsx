import { fireEvent, render, screen } from '@testing-library/react';
import { addOwnerWindow } from '@ui/owner-window';
import { noDragSelect } from './no-drag-select';

let stop: () => void;
/** jsdom draws nothing: a text here has letters of 10 px, on a line of 20 px */
let drawn: Map<Node, DOMRect>;
const draw = (element: Element, left: number, top = 0) =>
  element.childNodes.forEach(node => {
    if (node.nodeType !== Node.TEXT_NODE) return;
    drawn.set(node, new DOMRect(left, top, (node.nodeValue ?? '').length * 10, 20));
  });
const textAt = (x: number, y: number) =>
  [...drawn].find(([, at]) => x >= at.left && x < at.right && y >= at.top && y < at.bottom);

beforeEach(() => {
  drawn = new Map();
  Range.prototype.getClientRects = function () {
    return [drawn.get(this.startContainer)].filter(Boolean) as unknown as DOMRectList;
  };
  jest
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue(new DOMRect(0, 0, 5000, 5000));
  document.elementFromPoint = (x, y) => textAt(x, y)?.[0].parentElement ?? null;
  document.caretPositionFromPoint = (x, y) => {
    const at = textAt(x, y);
    if (!at) return null;
    return { offsetNode: at[0], offset: Math.round((x - at[1].left) / 10) } as CaretPosition;
  };
  stop = noDragSelect();
});
afterEach(() => {
  stop();
  jest.restoreAllMocks();
  getSelection()?.removeAllRanges();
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

it('leaves a text of the page, a field and a text to read to the browser', () => {
  const words = page();
  for (const pressed of [words, screen.getByLabelText('Lines'), screen.getByTestId('report')]) {
    fireEvent.mouseDown(pressed);
    expect(may('selectstart', pressed)).toBe(true);
    release();
  }
});

describe('a value', () => {
  beforeEach(() => void jest.useFakeTimers());
  afterEach(() => void jest.useRealTimers());

  /** A bar: "JSON" at 100 to 140, "2.4 KiB" at 150 to 220, a button at 300, and a page below */
  function bar() {
    render(
      <div data-node-canvas-container="">
        <div data-testid="bar">
          <span>JSON</span>
          <span>
            2.4<i style={{ display: 'inline' }}> KiB</i>
          </span>
          <button>Copy</button>
        </div>
        <p>The next text</p>
      </div>
    );
    for (const [text, left] of [
      ['JSON', 100],
      ['2.4', 150],
      ['KiB', 180],
      ['Copy', 300],
    ] as const)
      draw(screen.getByText(text), left);
    // As a bar's items are
    for (const item of screen.getByTestId('bar').children)
      (item as HTMLElement).style.display = 'block';
    draw(screen.getByText('The next text'), 0, 100);
  }
  const pressAt = (x: number, more = {}) =>
    fireEvent.mouseDown(document.elementFromPoint(x, 10) ?? screen.getByTestId('bar'), {
      clientX: x,
      clientY: 10,
      ...more,
    });
  const moveTo = (clientX: number, clientY = 10, buttons = 1) => {
    fireEvent.mouseMove(document.body, { clientX, clientY, buttons });
    // As a browser does after the event, from a selection set by the page too
    const selection = getSelection();
    if (buttons && selection?.rangeCount) selection.extend(screen.getByText('The next text'), 1);
    jest.advanceTimersToNextFrame();
  };
  const selected = () => getSelection()?.toString();

  it.each([
    ['right, over what comes after', 152, [500, 10], '2.4 KiB'],
    ['left, over what comes before', 218, [20, 10], '2.4 KiB'],
    ['down, over the next text', 152, [400, 110], '2.4 KiB'],
    ['down and to the left', 201, [0, 110], '2.4 K'],
    ['a part of the way', 162, [198, 10], '.4 K'],
    ['from beside its end', 230, [0, 10], '2.4 KiB'],
    ['from between two, closer to it', 147, [900, 10], '2.4 KiB'],
    ['from between two, closer to the other', 143, [0, 10], 'JSON'],
  ])('is selected alone by a drag to the %s', (_, from, [x, y], text) => {
    bar();
    pressAt(from);
    expect(may('selectstart', document.body)).toBe(false);
    moveTo((from + x) / 2);
    moveTo(x, y);
    expect(selected()).toBe(text);
    release();
    moveTo(0, 0, 0);
    expect(selected()).toBe(text);
  });

  it('can get shorter while it is pressed', () => {
    bar();
    pressAt(103);
    moveTo(138);
    expect(selected()).toBe('JSON');
    (screen.getByText('JSON').firstChild as Text).data = 'JS';
    expect(() => jest.advanceTimersToNextFrame()).not.toThrow();
    expect(selected()).toBe('JS');
  });

  it('is not what a press in the empty room or beside a button starts from', () => {
    bar();
    for (const from of [245, 290]) {
      pressAt(from);
      moveTo(20);
      expect(selected()).toBe('');
      release();
    }
  });

  it('is the browser’s for a double click and Shift', () => {
    bar();
    for (const more of [{ detail: 2 }, { shiftKey: true }]) {
      pressAt(160, more);
      expect(may('selectstart', document.body)).toBe(true);
      release();
    }
  });

  it.each([
    ['right', [900, 10], '4 KiB'],
    ['left', [0, 10], '2.'],
    ['down and to the left, over what comes before', [0, 110], '2.'],
  ])('is selected anew by a drag from what is selected of it, to the %s', (_, [x, y], text) => {
    bar();
    pressAt(152);
    moveTo(400);
    release();
    expect(selected()).toBe('2.4 KiB');

    pressAt(171);
    expect(may('dragstart', document.body)).toBe(false);
    expect(may('selectstart', document.body)).toBe(false);
    moveTo(x, y);
    release();
    expect(selected()).toBe(text);
  });

  it('is no longer selected after a click on it', () => {
    bar();
    pressAt(152);
    moveTo(400);
    release();
    pressAt(180);
    expect(selected()).toBe('');
    release();
    jest.advanceTimersToNextFrame();
    expect(selected()).toBe('');
  });

  it('is not selected by a press that something else drags with', () => {
    bar();
    screen.getByTestId('bar').addEventListener('mousedown', e => e.preventDefault());
    pressAt(160);
    moveTo(210);
    expect(selected()).toBe('');
  });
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

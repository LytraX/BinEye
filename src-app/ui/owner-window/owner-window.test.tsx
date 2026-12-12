import { render } from '@testing-library/react';
import {
  addOwnerWindow,
  everyWindow,
  focusedWindow,
  isElement,
  isHTMLElement,
  isNode,
  OwnerWindowProvider,
  ownerDocumentOf,
  ownerWindowOf,
  ownerWindows,
  useOwnerDocument,
  useOwnerWindow,
  type OwnerWindow,
} from './owner-window';

/** A second window: an iframe's, a realm of its own (its own element classes) */
function secondWindow(): { win: OwnerWindow; frame: HTMLIFrameElement } {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  const win = frame.contentWindow as OwnerWindow;
  return { win, frame };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('useOwnerWindow', () => {
  function Probe({ seen }: { seen: (win: Window, doc: Document) => void }) {
    seen(useOwnerWindow(), useOwnerDocument());
    return null;
  }

  it('is the global window outside any portal', () => {
    const seen = jest.fn();
    render(<Probe seen={seen} />);
    expect(seen).toHaveBeenLastCalledWith(window, document);
  });

  it('is the window set at the nearest provider', () => {
    const { win } = secondWindow();
    const seen = jest.fn();
    render(
      <OwnerWindowProvider value={win}>
        <Probe seen={seen} />
      </OwnerWindowProvider>
    );
    expect(seen).toHaveBeenLastCalledWith(win, win.document);
  });
});

describe('ownerWindowOf', () => {
  it("gives an element's window, a document's window, and the global one without either", () => {
    const { win } = secondWindow();
    const inner = win.document.createElement('div');
    win.document.body.append(inner);
    const outer = document.createElement('div');
    expect(ownerWindowOf(inner)).toBe(win);
    expect(ownerWindowOf(win.document)).toBe(win);
    expect(ownerWindowOf(outer)).toBe(window);
    expect(ownerWindowOf(null)).toBe(window);
    expect(ownerWindowOf(undefined)).toBe(window);
    expect(ownerDocumentOf(inner)).toBe(win.document);
    expect(ownerDocumentOf(win.document)).toBe(win.document);
    expect(ownerDocumentOf(null)).toBe(document);
  });

  it('knows elements of either window, where instanceof knows only its own', () => {
    const { win } = secondWindow();
    const inner = win.document.createElement('span');
    expect(inner instanceof HTMLElement).toBe(false);
    expect(isHTMLElement(inner)).toBe(true);
    expect(isElement(inner)).toBe(true);
    expect(isNode(win.document.createTextNode('x'))).toBe(true);
    expect(isElement(win.document.createTextNode('x'))).toBe(false);
    expect(isHTMLElement(document.createElement('span'))).toBe(true);
    for (const x of [null, undefined, {}, { nodeType: 1 }, 'div', window])
      expect(isElement(x)).toBe(false);
  });
});

describe('the open windows', () => {
  it('runs a setup for each window, now and as one opens, and its clean-up as one closes', () => {
    const { win } = secondWindow();
    const cleanUps: Window[] = [];
    const setup = jest.fn((w: Window) => () => {
      cleanUps.push(w);
    });
    const stop = everyWindow(setup);
    expect(setup.mock.calls.map(([w]) => w)).toEqual([window]);

    const unlist = addOwnerWindow(win);
    expect(setup.mock.calls.map(([w]) => w)).toEqual([window, win]);
    expect(ownerWindows()).toEqual([window, win]);

    unlist();
    expect(cleanUps).toEqual([win]);
    expect(ownerWindows()).toEqual([window]);
    unlist();
    expect(cleanUps).toEqual([win]);

    stop();
    expect(cleanUps).toEqual([win, window]);
  });

  it('keeps a window listed until the last of its portals goes', () => {
    const { win } = secondWindow();
    const cleanUp = jest.fn();
    const setup = jest.fn((w: Window) => (w === win ? cleanUp : undefined));
    const stop = everyWindow(setup);
    const one = addOwnerWindow(win);
    const other = addOwnerWindow(win);
    expect(setup).toHaveBeenCalledTimes(2);
    one();
    // The same portal again takes nothing more away
    one();
    expect(ownerWindows()).toEqual([window, win]);
    expect(cleanUp).not.toHaveBeenCalled();
    other();
    expect(ownerWindows()).toEqual([window]);
    expect(cleanUp).toHaveBeenCalledTimes(1);
    stop();
  });

  it('gives the focused window: a listed one while its document has the focus', () => {
    const { win } = secondWindow();
    const unlist = addOwnerWindow(win);
    const focus = jest.spyOn(win.document, 'hasFocus').mockReturnValue(true);
    expect(focusedWindow()).toBe(win);
    focus.mockReturnValue(false);
    expect(focusedWindow()).toBe(window);
    unlist();
    focus.mockReturnValue(true);
    expect(focusedWindow()).toBe(window);
  });
});

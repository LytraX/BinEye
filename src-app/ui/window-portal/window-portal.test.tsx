import { act, fireEvent, render, waitFor } from '@testing-library/react';
import type React from 'react';
import { createPortal } from 'react-dom';
import createCache from '@emotion/cache';
import { CacheProvider, css, jsx } from '@emotion/react';
import { everyWindow, ownerWindows, useOwnerWindow, type OwnerWindow } from '@ui/owner-window';
import { RULES_POLL_MS } from './copy-styles';
import { WindowStyles } from './window-styles';
import {
  captureHandlersAbove,
  CLOSED_POLL_MS,
  STOPPED,
  STYLES_WAIT_MS,
  WindowPortal,
} from './window-portal';

const COPY = '[data-window-portal-copy]';

/** The other window: an iframe's, a document and realm of its own */
function secondWindow(): OwnerWindow {
  const frame = document.createElement('iframe');
  document.body.append(frame);
  return frame.contentWindow as OwnerWindow;
}

function pageStyle(text: string, id: string): HTMLStyleElement {
  const style = document.createElement('style');
  style.id = id;
  style.textContent = text;
  document.head.append(style);
  return style;
}

/** The page's link between its two styles */
function pageLink(): HTMLLinkElement {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/styles/page.css';
  document.getElementById('first')?.after(link);
  return link;
}

/** A style element whose rules are in the object model alone, as a library's fast insertion does */
function ruledStyle(id: string, ...rules: string[]): HTMLStyleElement {
  const style = pageStyle('', id);
  for (const rule of rules) addRule(style, rule);
  return style;
}
const addRule = (style: HTMLStyleElement, rule: string) =>
  style.sheet?.insertRule(rule, style.sheet.cssRules.length);

const copyById = (id: string) => win.document.getElementById(id) as HTMLStyleElement;
const rulesOf = (style: HTMLStyleElement) =>
  Array.from(style.sheet?.cssRules ?? [], rule => rule.cssText.replace(/\s+/g, ' '));

/** The document's rules in the order of its sheets: the later wins between equals */
function cascade(doc: Document): string[] {
  return Array.from(doc.head.querySelectorAll('style')).flatMap(rulesOf);
}

let win: OwnerWindow;
beforeEach(() => {
  document.head.replaceChildren();
  pageStyle('.a { color: red; }', 'first');
  pageStyle('.b { color: blue; }', 'last');
  document.documentElement.setAttribute('data-joy-color-scheme', 'dark');
  document.body.className = 'page-body';
  win = secondWindow();
});
afterEach(() => {
  jest.useRealTimers();
  document.body.replaceChildren();
  document.head.replaceChildren();
  document.documentElement.removeAttribute('data-joy-color-scheme');
  document.body.className = '';
});

function Probe({ seen }: { seen: (win: Window) => void }) {
  seen(useOwnerWindow());
  return <button type="button">In the window</button>;
}

describe('WindowPortal', () => {
  it("copies the page's styles and root attributes, sets the title and draws its children there", async () => {
    pageLink();
    const seen = jest.fn();
    render(
      <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
        <Probe seen={seen} />
      </WindowPortal>
    );
    const copies = Array.from(win.document.head.querySelectorAll(COPY));
    // Not before the link's sheet is there
    expect(win.document.querySelector('button')).toBeNull();
    await act(async () => {
      win.document.querySelector('link')?.dispatchEvent(new win.Event('load'));
      await Promise.resolve();
    });
    // The page's address for a link, whatever the window's own
    expect(copies.map(e => e.id || (e as HTMLLinkElement).href)).toEqual([
      'first',
      new URL('/styles/page.css', location.href).href,
      'last',
    ]);
    expect(copies[0]?.textContent).toBe('.a { color: red; }');
    expect(win.document.documentElement.getAttribute('data-joy-color-scheme')).toBe('dark');
    expect(win.document.body.className).toBe('page-body');
    expect(win.document.title).toBe('The sidebar');
    expect(win.document.querySelector('[data-window-portal-root] button')?.textContent).toBe(
      'In the window'
    );
    expect(document.querySelector('button')).toBeNull();
    expect(seen).toHaveBeenLastCalledWith(win);
  });

  it('draws its children without a link that never loads, after a bounded wait', () => {
    jest.useFakeTimers();
    pageLink();
    render(
      <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
        <p>x</p>
      </WindowPortal>
    );
    act(() => jest.advanceTimersByTime(STYLES_WAIT_MS - 1));
    expect(win.document.querySelector('p')).toBeNull();
    act(() => jest.advanceTimersByTime(1));
    expect(win.document.querySelector('p')).not.toBeNull();
  });

  it('follows the page: a style added later, a style changed, one taken away, the scheme', async () => {
    pageLink();
    render(
      <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
        <p>x</p>
      </WindowPortal>
    );
    const later = pageStyle('.later { color: green; }', 'later');
    await waitFor(() => expect(win.document.getElementById('later')).not.toBeNull());
    later.textContent = '.later { color: olive; }';
    await waitFor(() =>
      expect(win.document.getElementById('later')?.textContent).toBe('.later { color: olive; }')
    );
    document.getElementById('first')?.remove();
    await waitFor(() => expect(win.document.getElementById('first')).toBeNull());
    document.documentElement.setAttribute('data-joy-color-scheme', 'light');
    await waitFor(() =>
      expect(win.document.documentElement.getAttribute('data-joy-color-scheme')).toBe('light')
    );
    expect(Array.from(win.document.head.querySelectorAll(COPY), e => e.id)).toEqual([
      '',
      'last',
      'later',
    ]);
  });

  it('takes its copies and its root away when it unmounts, and leaves the window open', () => {
    const close = jest.spyOn(win, 'close');
    const { unmount } = render(
      <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
        <p>x</p>
      </WindowPortal>
    );
    unmount();
    expect(win.document.head.querySelector(COPY)).toBeNull();
    expect(win.document.querySelector('[data-window-portal-root]')).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });

  it('Ctrl and the wheel do nothing anywhere in the window, which has no sheet', () => {
    const { unmount } = render(
      <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
        <p>x</p>
      </WindowPortal>
    );
    const { body } = win.document;
    expect(fireEvent.wheel(body, { deltaY: 40, ctrlKey: true })).toBe(false);
    expect(fireEvent.wheel(body, { deltaY: 40 })).toBe(true);
    unmount();
    expect(fireEvent.wheel(body, { deltaY: 40, ctrlKey: true })).toBe(true);
  });

  it("keeps React's events in the window out of the page's tree", () => {
    const outer = jest.fn();
    const inner = jest.fn();
    render(
      <div onClick={outer} onKeyDown={outer}>
        <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
          <button type="button" onClick={inner}>
            In the window
          </button>
        </WindowPortal>
      </div>
    );
    const button = win.document.querySelector('button');
    if (!button) throw new Error('no button');
    // The window's own document still sees the event
    const inDocument = jest.fn();
    win.document.addEventListener('click', inDocument);
    act(() => {
      button.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    expect(inner).toHaveBeenCalledTimes(1);
    expect(inDocument).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
  });

  it('reports the window going away once, by its own event', () => {
    const onClose = jest.fn();
    render(
      <WindowPortal win={win} title="The sidebar" onClose={onClose}>
        <p>x</p>
      </WindowPortal>
    );
    act(() => {
      win.dispatchEvent(new win.Event('pagehide'));
      win.dispatchEvent(new win.Event('beforeunload'));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('reports a close no event told of, by its poll', () => {
    jest.useFakeTimers();
    const onClose = jest.fn();
    render(
      <WindowPortal win={win} title="The sidebar" onClose={onClose}>
        <p>x</p>
      </WindowPortal>
    );
    act(() => jest.advanceTimersByTime(CLOSED_POLL_MS * 2));
    expect(onClose).not.toHaveBeenCalled();
    Object.defineProperty(win, 'closed', { configurable: true, value: true });
    act(() => jest.advanceTimersByTime(CLOSED_POLL_MS));
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => jest.advanceTimersByTime(CLOSED_POLL_MS * 4));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('rules a style library adds through the object model', () => {
  const portal = (children: React.ReactNode = <p>x</p>) => (
    <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
      {children}
    </WindowPortal>
  );

  it('are added to the copy one by one, the rules already there left alone', () => {
    jest.useFakeTimers();
    const source = ruledStyle('fast', '.x { color: red; }', '.y { color: blue; }');
    render(portal());
    const copy = copyById('fast');
    expect(rulesOf(copy)).toEqual(rulesOf(source));
    const sheet = copy.sheet;
    const before = Array.from(sheet?.cssRules ?? []);

    addRule(source, '.z { color: green; }');
    act(() => jest.advanceTimersByTime(RULES_POLL_MS));
    expect(rulesOf(copy)).toEqual(rulesOf(source));
    // The same sheet with the same rules, one more after them
    expect(copy.sheet).toBe(sheet);
    expect(Array.from(copy.sheet?.cssRules ?? []).slice(0, 2)).toEqual(before);
    expect(copy.sheet?.cssRules[0]).toBe(before[0]);

    // Put first, and one taken away: the copy is made again
    source.sheet?.insertRule('.first { color: black; }', 0);
    act(() => jest.advanceTimersByTime(RULES_POLL_MS));
    expect(rulesOf(copy)).toEqual(rulesOf(source));
    source.sheet?.deleteRule(1);
    act(() => jest.advanceTimersByTime(RULES_POLL_MS));
    expect(rulesOf(copy)).toEqual(rulesOf(source));
  });

  it("are in the window the moment the page's cache adds them, with no timer", () => {
    jest.useFakeTimers();
    const cache = createCache({ key: 'page', container: document.head, speedy: true });
    cache.sheet.insert('.early { color: red; }');
    render(<CacheProvider value={cache}>{portal()}</CacheProvider>);
    const all = () => cascade(win.document).join(' ');
    expect(all()).toContain('.early');
    cache.sheet.insert('.late { color: blue; }');
    expect(all()).toContain('.late');
  });

  it("leaves the page's cache working when the window is gone", () => {
    const cache = createCache({ key: 'page', container: document.head, speedy: true });
    const { unmount } = render(<CacheProvider value={cache}>{portal()}</CacheProvider>);
    unmount();
    cache.sheet.insert('.after { color: blue; }');
    expect(cascade(document).join(' ')).toContain('.after');
    expect(cascade(win.document).join(' ')).not.toContain('.after');
  });

  it('win and lose as in the page: a module rule after the library’s rules wins in both', () => {
    // The page: reset, the library's styles, then a module's, whose rules are as specific
    const library = document.createElement('meta');
    document.getElementById('first')?.after(library);
    const cache = createCache({
      key: 'page',
      container: document.head,
      insertionPoint: library,
      speedy: true,
    });
    const Boxed = () => jsx('i', { css: css({ color: 'rgb(1, 2, 3)' }) }, 'boxed');
    render(
      <CacheProvider value={cache}>
        <Boxed />
        {portal(<Boxed />)}
      </CacheProvider>
    );
    for (const doc of [document, win.document]) {
      const rules = cascade(doc);
      // The library's own rule for the element drawn in this document
      const name = doc.querySelector('i')?.className.split(' ')[0];
      expect(name).toBeTruthy();
      const own = rules.findIndex(rule => rule.startsWith(`.${name}`));
      const module = rules.findIndex(rule => rule.startsWith('.b '));
      const reset = rules.findIndex(rule => rule.startsWith('.a '));
      expect(reset).toBeGreaterThanOrEqual(0);
      expect(own).toBeGreaterThan(reset);
      expect(module).toBeGreaterThan(own);
    }
  });

  it('are made in the window for what the page’s tree draws there: its one edit popper', () => {
    const Field = ({ of }: { of: Window }) => (
      <WindowStyles win={of}>
        {createPortal(jsx('u', { css: css({ color: 'rgb(4, 5, 6)' }) }, 'x'), of.document.body)}
      </WindowStyles>
    );
    const page = (of: Window) => (
      <>
        {portal()}
        <Field of={of} />
      </>
    );
    const { rerender } = render(page(window));
    const keyIn = (doc: Document) => doc.querySelector('u')?.className.replace(/-[^-]*$/, '');
    const pageKey = keyIn(document);
    rerender(page(win));
    const key = keyIn(win.document);
    expect(key).toMatch(/^bm-window-/);
    expect(pageKey).not.toMatch(/^bm-window-/);
    // In the window's own sheet, at once, and not through a copy
    const own = win.document.head.querySelector(`style[data-emotion="${key}"]`) as HTMLStyleElement;
    expect(own.hasAttribute('data-window-portal-copy')).toBe(false);
    expect(win.getComputedStyle(win.document.querySelector('u') as Element).color).toBe(
      'rgb(4, 5, 6)'
    );
    rerender(page(window));
    expect(keyIn(document)).toBe(pageKey);
  });

  it('follow a sheet’s media and whether it’s off', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
    const source = pageStyle('.wide { color: red; }', 'wide');
    source.media = 'screen';
    render(portal());
    expect(copyById('wide').media).toBe('screen');
    source.media = 'print';
    await act(async () => {
      await Promise.resolve();
    });
    expect(copyById('wide').media).toBe('print');
    if (source.sheet) source.sheet.disabled = true;
    act(() => jest.advanceTimersByTime(RULES_POLL_MS));
    expect(copyById('wide').sheet?.disabled).toBe(true);
    if (source.sheet) source.sheet.disabled = false;
    act(() => jest.advanceTimersByTime(RULES_POLL_MS));
    expect(copyById('wide').sheet?.disabled).toBe(false);
  });
});

describe('two portals in one window', () => {
  it('keep it listed until the last one goes', () => {
    const cleanUp = jest.fn();
    const setup = jest.fn((w: Window) => (w === win ? cleanUp : undefined));
    const stop = everyWindow(setup);
    const one = (
      <WindowPortal win={win} title="One" onClose={() => undefined}>
        <p>1</p>
      </WindowPortal>
    );
    const first = render(one);
    const second = render(one);
    expect(setup.mock.calls.filter(([w]) => w === win)).toHaveLength(1);
    first.unmount();
    expect(ownerWindows()).toEqual([window, win]);
    expect(cleanUp).not.toHaveBeenCalled();
    second.unmount();
    expect(ownerWindows()).toEqual([window]);
    expect(cleanUp).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("the window's events and the page's tree", () => {
  /** The events whose DOM name isn't their React one in lower case, and the ones not by that name */
  const DOM_NAMES: Record<string, string> = {
    onDoubleClick: 'dblclick',
    onFocus: 'focusin',
    onBlur: 'focusout',
  };
  /** React makes these of others, or keeps them to a focused field */
  const DERIVED = new Set(['onBeforeInput', 'onSelect', 'onChange', 'onKeyPress', 'onDragExit']);

  it('reach no handler of an element around the portal', () => {
    const outer = jest.fn();
    const inner = jest.fn();
    const all = (handler: () => void) =>
      Object.fromEntries(STOPPED.map(name => [name, handler])) as React.HTMLAttributes<Element>;
    render(
      <div {...all(outer)}>
        <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
          <b {...all(inner)}>x</b>
        </WindowPortal>
      </div>
    );
    const target = win.document.querySelector('b') as HTMLElement;
    for (const name of STOPPED.filter(name => !DERIVED.has(name))) {
      inner.mockClear();
      const type = DOM_NAMES[name] ?? name.slice(2).toLowerCase();
      act(() => {
        const event = new win.Event(type, { bubbles: true });
        target.dispatchEvent(Object.assign(event, { ctrlKey: false }));
      });
      expect([name, inner.mock.calls.length > 0]).toEqual([name, true]);
    }
    expect(outer).not.toHaveBeenCalled();
  });

  it('would reach a capture handler above it: one put there is told of in the console', () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const portal = (
      <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
        <p>x</p>
      </WindowPortal>
    );
    const { rerender, container } = render(
      <section onClick={() => undefined}>
        <div>{portal}</div>
      </section>
    );
    const place = () => container.querySelector('[data-window-portal-place]') as Element;
    expect(captureHandlersAbove(place())).toEqual([]);
    expect(error).not.toHaveBeenCalled();
    rerender(
      <section onClickCapture={() => undefined}>
        <div onKeyDownCapture={() => undefined}>{portal}</div>
      </section>
    );
    expect(captureHandlersAbove(place())).toEqual([
      'div onKeyDownCapture',
      'section onClickCapture',
    ]);
    rerender(
      <section onClickCapture={() => undefined}>
        <div>
          <WindowPortal win={win} title="Again" onClose={() => undefined}>
            <p>y</p>
          </WindowPortal>
        </div>
      </section>
    );
    expect(error).toHaveBeenCalledWith(expect.stringContaining('section onClickCapture'));
    error.mockRestore();
  });
});

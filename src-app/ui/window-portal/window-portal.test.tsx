import { act, render, waitFor } from '@testing-library/react';
import { useOwnerWindow, type OwnerWindow } from '@ui/owner-window';
import { CLOSED_POLL_MS, WindowPortal } from './window-portal';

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

let win: OwnerWindow;
beforeEach(() => {
  document.head.replaceChildren();
  pageStyle('.a { color: red; }', 'first');
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/styles/page.css';
  document.head.append(link);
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
  it("copies the page's styles and root attributes, sets the title and draws its children there", () => {
    const seen = jest.fn();
    render(
      <WindowPortal win={win} title="The sidebar" onClose={() => undefined}>
        <Probe seen={seen} />
      </WindowPortal>
    );
    const copies = Array.from(win.document.head.querySelectorAll(COPY));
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

  it('follows the page: a style added later, a style changed, one taken away, the scheme', async () => {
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

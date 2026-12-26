/** The kind of what is on the clipboard, as the desktop's host or the browser tells it */
import type { ClipboardKind } from '@shared/host/bindings';

let read: jest.Mock;

/** The hook in a page just loaded: the module follows the clipboard once. With its own React */
function newPage() {
  jest.resetModules();
  const { act, renderHook } = jest.requireActual<typeof import('@testing-library/react/pure')>(
    '@testing-library/react/pure'
  );
  const { useClipboardKind, watchForNothing } =
    jest.requireActual<typeof import('./clipboard-kind')>('./clipboard-kind');
  return { act, watchForNothing, show: () => renderHook(() => useClipboardKind()).result };
}

beforeEach(() => {
  read = jest.fn();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: Object.assign(new EventTarget(), { read, readText: read }),
  });
});
afterEach(() => {
  expect(read).not.toHaveBeenCalled();
  delete window.clipboardKind;
  delete (window as Partial<Window>).bineye;
});

it('in a browser it’s unknown until the browser tells, and with no text or picture', () => {
  const { act, show } = newPage();
  const result = show();
  const change = (types?: string[]) =>
    act(
      () =>
        void navigator.clipboard.dispatchEvent(
          Object.assign(new Event('clipboardchange'), types && { types })
        )
    );
  expect(result.current).toBe('unknown');
  for (const [types, kind] of [
    [['text/plain', 'text/html'], 'text'],
    [['image/png', 'text/html'], 'picture'],
    [['image/png', 'text/plain'], 'both'],
    // BinEye's nodes have no text beside them
    [['text/html'], 'nodes'],
    // Files, or nothing
    [[], 'unknown'],
  ] as const) {
    change([...types]);
    expect(result.current).toBe(kind);
  }
  change();
  expect(result.current).toBe('unknown');
});

it('a plain text alone may be the names of files, but on Windows', () => {
  const { kindOfTypes } = jest.requireActual<typeof import('./clipboard-kind')>('./clipboard-kind');
  expect(kindOfTypes(['text/plain'], 'windows')).toBe('text');
  for (const os of ['linux', 'macos']) {
    expect(kindOfTypes(['text/plain'], os)).toBe('unknown');
    expect(kindOfTypes(['text/plain', 'text/html'], os)).toBe('text');
  }
});

it('how many nodes there are is known of this window’s own copy alone', () => {
  jest.useFakeTimers();
  jest.resetModules();
  const { act, renderHook } = jest.requireActual<typeof import('@testing-library/react/pure')>(
    '@testing-library/react/pure'
  );
  const { isStillOwnCopy, noteCopiedNodes, useClipboardKind, useCopiedNodes } =
    jest.requireActual<typeof import('./clipboard-kind')>('./clipboard-kind');
  const { result } = renderHook(() => [useClipboardKind(), useCopiedNodes()]);
  const change = () =>
    act(
      () =>
        void navigator.clipboard.dispatchEvent(
          Object.assign(new Event('clipboardchange'), { types: ['text/html'] })
        )
    );
  act(() => noteCopiedNodes(1));
  change();
  expect(result.current).toEqual(['nodes', 1]);
  expect(isStillOwnCopy()).toBe(true);
  act(() => void jest.advanceTimersByTime(5000));
  change();
  expect(result.current).toEqual(['nodes', null]);
  expect(isStillOwnCopy()).toBe(false);
  jest.useRealTimers();
});

it('VS Code on Linux isn’t listened to', () => {
  const agent = jest.spyOn(navigator, 'userAgent', 'get');
  const listened = jest.spyOn(navigator.clipboard, 'addEventListener');
  (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi = () => ({});
  for (const [system, times] of [
    ['X11; Linux x86_64', 0],
    ['Windows NT 10.0; Win64; x64', 1],
  ] as const) {
    agent.mockReturnValue(`Mozilla/5.0 (${system}) Code/1.151`);
    expect(newPage().show().current).toBe('unknown');
    expect(listened).toHaveBeenCalledTimes(times);
  }
  delete (globalThis as { acquireVsCodeApi?: unknown }).acquireVsCodeApi;
  agent.mockRestore();
});

describe('on the desktop', () => {
  let answer: (kind: ClipboardKind) => void;
  let listened: jest.SpyInstance;
  beforeEach(() => {
    window.bineye = {};
    window.clipboardKind = jest.fn(
      () => new Promise(resolve => (answer = kind => resolve({ success: true, kind })))
    );
    listened = jest.spyOn(navigator.clipboard, 'addEventListener');
  });

  it('the host says what is there at the start, and each change, and the browser isn’t asked', async () => {
    const { act, show } = newPage();
    const result = show();
    show();
    expect(window.clipboardKind).toHaveBeenCalledTimes(1);
    await act(() => Promise.resolve(answer('files')));
    expect(result.current).toBe('files');
    act(() => window.bineye.clipboard?.('none'));
    expect(result.current).toBe('none');
    expect(listened).not.toHaveBeenCalled();
  });

  it('a change told before the first answer is the newer', async () => {
    const { act, show } = newPage();
    const result = show();
    act(() => window.bineye.clipboard?.('text'));
    await act(() => Promise.resolve(answer('none')));
    expect(result.current).toBe('text');
  });

  it('a paste that found nothing says so until the next copy, of the same kind too', () => {
    const { act, show, watchForNothing } = newPage();
    const result = show();
    const copy = (kind: ClipboardKind) => act(() => window.bineye.clipboard?.(kind));
    copy('text');
    act(watchForNothing());
    expect(result.current).toBe('none');
    copy('text');
    expect(result.current).toBe('text');
    // Copied while the paste was on its way
    const foundNothing = watchForNothing();
    copy('text');
    act(foundNothing);
    expect(result.current).toBe('text');
  });
});

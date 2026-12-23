/** A browser's popups for the tests of the sidebar's own window: iframes with a real one's controls */
import { act } from '@testing-library/react';
import { FRAME, READY } from './sidebar-window';

export interface OpenedWindow {
  url: string;
  name: string;
  features: string;
  win: Window & typeof globalThis;
  at: { screenX: number; screenY: number; outerWidth: number; outerHeight: number };
  focus: jest.Mock;
}

/** `window.open` in place of the browser's; `prepare` runs on each window before anything is drawn */
export function fakeWindows(prepare: (win: Window & typeof globalThis) => void = () => undefined) {
  const opened: OpenedWindow[] = [];
  function open(url: string, name: string, features = ''): Window {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const win = frame.contentWindow as OpenedWindow['win'];
    const n = (key: string) => Number(new RegExp(`${key}=(-?\\d+)`).exec(features)?.[1]);
    const at = {
      screenX: n('left'),
      screenY: n('top'),
      outerWidth: n('width') + FRAME.width,
      outerHeight: n('height') + FRAME.height,
    };
    let closed = false;
    const focus = jest.fn();
    for (const key of Object.keys(at) as (keyof typeof at)[])
      Object.defineProperty(win, key, { configurable: true, get: () => at[key] });
    Object.defineProperty(win, 'closed', { configurable: true, get: () => closed });
    Object.assign(win, {
      focus,
      matchMedia: window.matchMedia,
      close: () => void (closed = true),
      moveTo: (x: number, y: number) => Object.assign(at, { screenX: x, screenY: y }),
      resizeTo: (w: number, h: number) => Object.assign(at, { outerWidth: w, outerHeight: h }),
    });
    prepare(win);
    opened.push({ url, name, features, win, at, focus });
    return win;
  }
  return { opened, open: open as typeof window.open };
}

/** The window's page says it's ready, as it does at each load */
export function windowReady(win: Window): void {
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: READY,
        origin: location.origin,
        source: win as unknown as MessageEventSource,
      })
    );
  });
}

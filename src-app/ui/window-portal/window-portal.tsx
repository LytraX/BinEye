/**
 * Draws its children into another, already opened, same-origin window (UI.md, "Drawn in another
 * window"). The app stays one: the children keep the page's stores, contexts and engine, and only
 * their elements are in the other window.
 * - **Styles:** the page's style sheets are copied into the window and kept in step
 *   (copy-styles.ts); the styles a style library makes for the children go straight into the
 *   window's head (an emotion cache of the window's own).
 * - **Content:** the window's title, and the children in a root element of its body, below the
 *   owner-window context (ui/owner-window), so they listen, measure and mount their poppers there.
 * - **Events:** React's events from the window never go on into the page's tree, where the
 *   elements around the portal would act on them (the sheet's keys, a press on the canvas). Only
 *   React's walk stops: the event goes on in the window's own document, where its menus' and drags'
 *   listeners are.
 * - **Closing:** the window closing (closed by the reader, reloaded or gone) is reported once, so
 *   the owner unmounts the portal. The portal unmounting leaves the window open: closing it is the
 *   owner's call.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import createCache from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import { addOwnerWindow, OwnerWindowProvider } from '@ui/owner-window';
import { copyStyles } from './copy-styles';

/** How often the window's `closed` is checked, for a close no event reported */
export const CLOSED_POLL_MS = 500;

export interface WindowPortalProps {
  /** The window to draw into: opened, same-origin */
  win: Window;
  /** The window's title */
  title: string;
  /** The window closed: its owner unmounts the portal */
  onClose: () => void;
  children: ReactNode;
}

/**
 * Stops a React event's walk up React's tree without stopping it in the document: React's own
 * `stopPropagation()` stops both, and the window's listeners (a menu's click-away, a drag's moves)
 * are on its document
 */
function stopReactWalk(e: { isPropagationStopped: () => boolean }) {
  e.isPropagationStopped = () => true;
}

/** The React events kept out of the page's tree */
const STOPPED = [
  'onKeyDown',
  'onKeyUp',
  'onKeyPress',
  'onMouseDown',
  'onMouseUp',
  'onMouseMove',
  'onClick',
  'onDoubleClick',
  'onContextMenu',
  'onPointerDown',
  'onPointerUp',
  'onPointerMove',
  'onPointerCancel',
  'onWheel',
  'onTouchStart',
  'onTouchMove',
  'onTouchEnd',
  'onFocus',
  'onBlur',
  'onInput',
  'onChange',
  'onBeforeInput',
  'onCopy',
  'onCut',
  'onPaste',
  'onDragStart',
  'onDragOver',
  'onDragEnter',
  'onDragLeave',
  'onDrop',
] as const;
const STOP_HANDLERS = Object.fromEntries(STOPPED.map(name => [name, stopReactWalk]));

const ROOT_STYLE = {
  position: 'fixed',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
} as const;

/** Reports the window closing once: its own events, and a poll of `closed` for the rest */
function watchClose(win: Window, onClose: () => void): () => void {
  let done = false;
  const closed = () => {
    if (done) return;
    done = true;
    stop();
    onClose();
  };
  const timer = setInterval(() => {
    if (win.closed) closed();
  }, CLOSED_POLL_MS);
  win.addEventListener('pagehide', closed);
  win.addEventListener('beforeunload', closed);
  function stop() {
    clearInterval(timer);
    try {
      win.removeEventListener('pagehide', closed);
      win.removeEventListener('beforeunload', closed);
    } catch {
      // A window that's gone has no listeners to remove
    }
  }
  return stop;
}

let cacheCount = 0;

/** A style cache's key: lower-case letters only (the style library's rule), one per portal */
function cacheKey(): string {
  let n = cacheCount++;
  let letters = '';
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `bm-window-${letters}`;
}

export function WindowPortal({ win, title, onClose, children }: WindowPortalProps) {
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  const cache = useMemo(
    () => createCache({ key: cacheKey(), container: win.document.head }),
    [win]
  );

  useLayoutEffect(() => {
    const doc = win.document;
    const stopStyles = copyStyles(document, doc);
    const element = doc.createElement('div');
    element.setAttribute('data-window-portal-root', '');
    doc.body.append(element);
    const unlist = addOwnerWindow(win);
    setRoot(element);
    return () => {
      unlist();
      stopStyles();
      element.remove();
      setRoot(null);
    };
  }, [win]);

  useEffect(() => {
    win.document.title = title;
  }, [win, title]);

  useEffect(() => watchClose(win, () => closeRef.current()), [win]);

  if (!root) return null;
  return createPortal(
    <OwnerWindowProvider value={win}>
      <CacheProvider value={cache}>
        <div style={ROOT_STYLE} {...STOP_HANDLERS}>
          {children}
        </div>
      </CacheProvider>
    </OwnerWindowProvider>,
    root
  );
}

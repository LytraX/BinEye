/**
 * Draws its children into another, already opened, same-origin window (UI.md, "Drawn in another
 * window"). The app stays one: the children keep the page's stores, contexts and engine, and only
 * their elements are in the other window.
 * - **Styles:** the page's style sheets are copied into the window and kept in step
 *   (copy-styles.ts); the styles a style library makes for the children go straight into the
 *   window's head (an emotion cache of the window's own), where the page's library has its own.
 *   What the page's own tree draws there does the same through `WindowStyles` (window-styles.tsx).
 *   The children are drawn once the copied sheets have loaded, so nothing is laid out without them.
 * - **Content:** the window's title, and the children in a root element of its body, below the
 *   owner-window context (ui/owner-window), so they listen, measure and mount their poppers there.
 * - **Events:** React's events from the window never go on into the page's tree, where the
 *   elements around the portal would act on them (the sheet's keys, a press on the canvas). Only
 *   React's walk stops: the event goes on in the window's own document, where its menus' and drags'
 *   listeners are. **An ancestor's capture handler (`onClickCapture`) can't be kept out:** React
 *   runs it on the way down, before anything here. None may be above a portal; a development
 *   build says so in the console when one is (`captureHandlersAbove`).
 * - **Closing:** the window closing (closed by the reader, reloaded or gone) is reported once, so
 *   the owner unmounts the portal. The portal unmounting leaves the window open: closing it is the
 *   owner's call.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import createCache, { type EmotionCache } from '@emotion/cache';
import { __unsafe_useEmotionCache as usePageCache, CacheProvider } from '@emotion/react';
import { dropZoomWheel } from '@ui/own-wheel';
import { addOwnerWindow, OwnerWindowProvider } from '@ui/owner-window';
import { copyStyles } from './copy-styles';
import { addWindowCache } from './window-styles';

/** How often the window's `closed` is checked, for a close no event reported */
export const CLOSED_POLL_MS = 500;
/** The children are drawn without a copied sheet that hasn't loaded by then */
export const STYLES_WAIT_MS = 2000;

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
export const STOPPED = [
  'onKeyDown',
  'onKeyUp',
  'onKeyPress',
  'onMouseDown',
  'onMouseUp',
  'onMouseMove',
  'onMouseOver',
  'onMouseOut',
  'onClick',
  'onDoubleClick',
  'onAuxClick',
  'onContextMenu',
  'onPointerDown',
  'onPointerUp',
  'onPointerMove',
  'onPointerCancel',
  'onPointerOver',
  'onPointerOut',
  'onGotPointerCapture',
  'onLostPointerCapture',
  'onWheel',
  'onTouchStart',
  'onTouchMove',
  'onTouchEnd',
  'onTouchCancel',
  'onFocus',
  'onBlur',
  'onInput',
  'onChange',
  'onBeforeInput',
  'onSelect',
  'onSubmit',
  'onReset',
  'onCopy',
  'onCut',
  'onPaste',
  'onCompositionStart',
  'onCompositionUpdate',
  'onCompositionEnd',
  'onDrag',
  'onDragStart',
  'onDragEnd',
  'onDragOver',
  'onDragEnter',
  'onDragLeave',
  'onDragExit',
  'onDrop',
  'onAnimationStart',
  'onAnimationIteration',
  'onAnimationEnd',
  'onTransitionRun',
  'onTransitionStart',
  'onTransitionCancel',
  'onTransitionEnd',
] as const;
const STOP_HANDLERS = Object.fromEntries(STOPPED.map(name => [name, stopReactWalk]));

/**
 * The capture handlers React would run on the elements above `place` for an event in a portal drawn
 * there, as `<element> <handler>`: they can't be kept out, so none may be there
 */
export function captureHandlersAbove(place: Element): string[] {
  const found: string[] = [];
  for (let el = place.parentElement; el; el = el.parentElement) {
    const key = Object.keys(el).find(name => name.startsWith('__reactProps$'));
    const props = key ? (el as unknown as Record<string, Record<string, unknown>>)[key] : {};
    for (const [name, value] of Object.entries(props))
      if (/^on[A-Z].*Capture$/.test(name) && value && !/^on(Got|Lost)PointerCapture$/.test(name))
        found.push(`${el.tagName.toLowerCase()} ${name}`);
  }
  return found;
}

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
  const [drawn, setDrawn] = useState<{ root: HTMLElement; cache: EmotionCache } | null>(null);
  const placeRef = useRef<HTMLSpanElement>(null);
  const pageCache = usePageCache();
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useLayoutEffect(() => {
    const doc = win.document;
    const styles = copyStyles(document, doc, pageCache ?? undefined);
    const cache = createCache({
      key: cacheKey(),
      container: doc.head,
      insertionPoint: styles.point,
    });
    const root = doc.createElement('div');
    root.setAttribute('data-window-portal-root', '');
    doc.body.append(root);
    const unlist = addOwnerWindow(win);
    const unlistCache = addWindowCache(win, cache);
    let waiting = true;
    const draw = () => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      setDrawn({ root, cache });
    };
    const timer = setTimeout(draw, STYLES_WAIT_MS);
    if (styles.waits) void styles.loaded.then(draw);
    else draw();
    return () => {
      waiting = false;
      clearTimeout(timer);
      unlist();
      unlistCache();
      styles.stop();
      root.remove();
      setDrawn(null);
    };
  }, [win, pageCache]);

  useEffect(() => {
    win.document.title = title;
  }, [win, title]);

  useEffect(() => watchClose(win, () => closeRef.current()), [win]);
  useEffect(() => dropZoomWheel(win.document), [win]);

  useEffect(() => {
    if (process.env.NODE_ENV === 'production' || !placeRef.current) return;
    const above = captureHandlersAbove(placeRef.current);
    if (above.length)
      console.error(`WindowPortal: the window's events reach the page through ${above.join(', ')}`);
  });

  return (
    <>
      {process.env.NODE_ENV !== 'production' && (
        <span ref={placeRef} hidden data-window-portal-place />
      )}
      {drawn &&
        createPortal(
          <OwnerWindowProvider value={win}>
            <CacheProvider value={drawn.cache}>
              <div style={ROOT_STYLE} {...STOP_HANDLERS}>
                {children}
              </div>
            </CacheProvider>
          </OwnerWindowProvider>,
          drawn.root
        )}
    </>
  );
}

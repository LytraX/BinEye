import { RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { BlockType } from '@shared/tools/words/domain/blocks';
import { ratioToPx } from '@/words/ui/blocks-minimap';
import { RowWindow, rowMinWidth, rowWindow, sameWindow } from './row-window';

/** The last width of a row scroller: a new row estimates its first window from it */
let lastScrollerWidth: number | null = null;

interface ScrollMetrics {
  left: number;
  width: number;
}

interface UseRowWindowOptions {
  scrollerRef: RefObject<HTMLDivElement | null>;
  type: BlockType;
  bits: number;
  count: number;
  /** The row's saved position (ratio): the first window is estimated there, before any measure */
  savedRatio?: number | null;
}

/**
 * The window of blocks a row renders. It follows the scroller's `scroll` events and its size (its
 * own `ResizeObserver`, so no layout is forced). A change of window renders synchronously
 * (`flushSync`): scroll events and resize callbacks come before the frame is painted, so the blocks
 * coming into view are there in the same frame. `follow` moves the window for a position the row
 * was just scrolled to (a ScrLock sync), before its scroll event.
 */
export function useRowWindow({ scrollerRef, type, bits, count, savedRatio }: UseRowWindowOptions) {
  const [metrics, setMetrics] = useState<ScrollMetrics>(() => {
    const width = lastScrollerWidth ?? window.innerWidth;
    const range = Math.max(0, rowMinWidth(type, bits, count) - width);
    return { left: ratioToPx(savedRatio ?? null, range), width };
  });
  /** The metrics the window was last rendered (or requested) with */
  const shownRef = useRef(metrics);
  const widthRef = useRef(metrics.width);
  // The row's geometry, for the listeners (set up once)
  const geometryRef = useRef({ type, bits, count });
  geometryRef.current = { type, bits, count };

  const follow = useCallback((left: number) => {
    const { type, bits, count } = geometryRef.current;
    const shown = shownRef.current;
    const next = { left, width: widthRef.current };

    if (
      sameWindow(
        rowWindow(type, bits, count, next.left, next.width),
        rowWindow(type, bits, count, shown.left, shown.width)
      )
    ) {
      return;
    }

    shownRef.current = next;
    flushSync(() => setMetrics(next));
  }, []);

  useEffect(() => {
    const scroller = scrollerRef.current;

    if (!scroller) {
      return;
    }

    const handleScroll = () => follow(scroller.scrollLeft);
    // Read after layout: the width from the entry; scrollLeft is clean then
    const observer = new ResizeObserver(([entry]) => {
      widthRef.current = entry.contentRect.width;
      lastScrollerWidth = widthRef.current;
      follow(scroller.scrollLeft);
    });

    observer.observe(scroller);
    scroller.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      observer.disconnect();
      scroller.removeEventListener('scroll', handleScroll);
    };
  }, [scrollerRef, follow]);

  const shownWindow: RowWindow = rowWindow(type, bits, count, metrics.left, metrics.width);

  return { shownWindow, follow };
}

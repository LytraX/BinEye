import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { coverForDrag } from '@ui/drag-cover';
import { BitIntResolution, BlockType } from '@shared/domain/blocks';
import {
  boxesFromExtents,
  MinimapBox,
  MinimapExtent,
  pxToRatio,
  ratioToPx,
  sameBoxes,
  scrollRange,
  thumbGeometry,
  thumbOffsetToPx,
  trackPointToPx,
} from './geometry';
import { BlocksMinimapProps, MinimapScrollPosition } from './types';

/** How long after a user input (wheel, touch, pointer, key, focus) a scroll counts as the user's */
const USER_INPUT_MS = 500;

const NO_BOXES: readonly MinimapBox[] = [];

interface ContentMetrics {
  position: number;
  scrollSize: number;
  clientSize: number;
  range: number;
}

interface Controller {
  /** Re-read the sizes: scroll flag, track, measured boxes, pending restore, thumb */
  measure: () => void;
  /** Scroll without reporting it */
  scrollTo: (px: number) => MinimapScrollPosition;
  /** The next scroll events (for `USER_INPUT_MS`) are the user's */
  markUserInput: () => void;
  read: () => ContentMetrics | null;
  trackSize: () => number;
}

export function useBlocksMinimapHandler({
  ref,
  contentRef,
  orientation,
  boxes,
  savedPosition,
  restoreKey,
  setHasScroll,
  onScroll,
}: Pick<
  BlocksMinimapProps,
  | 'ref'
  | 'contentRef'
  | 'orientation'
  | 'boxes'
  | 'savedPosition'
  | 'restoreKey'
  | 'setHasScroll'
  | 'onScroll'
>) {
  const isHorizontal = orientation === 'horizontal';
  const measuresChildren = boxes === undefined;
  const scrollbarRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const [trackSize, setTrackSize] = useState(0);
  const [measuredBoxes, setMeasuredBoxes] = useState<readonly MinimapBox[]>(NO_BOXES);
  const controllerRef = useRef<Controller | null>(null);
  // The latest props, for the listeners (set up once per content element)
  const latestRef = useRef({ setHasScroll, onScroll, savedPosition });
  latestRef.current = { setHasScroll, onScroll, savedPosition };
  /** A restore still to apply (ratio, `null` for the start), `undefined` once the user scrolled */
  const restoreRef = useRef<number | null | undefined>(undefined);

  // A passive effect: the horizontal minimap comes before its content, whose ref isn't attached
  // yet when the minimap's layout effects run at mount
  useEffect(() => {
    const content = contentRef.current;
    const track = scrollbarRef.current;

    if (!content || !track) {
      return;
    }

    /** A position this minimap scrolled to, whose scroll event isn't the user's */
    let expectedPosition: number | null = null;
    let userInputUntil = 0;
    /** Whether the last pointerdown was in the content or the track (keyboard scrolling goes there) */
    let pointerInside = false;
    let trackLength = 0;

    const read = (): ContentMetrics => {
      const position = isHorizontal ? content.scrollLeft : content.scrollTop;
      const scrollSize = isHorizontal ? content.scrollWidth : content.scrollHeight;
      const clientSize = isHorizontal ? content.clientWidth : content.clientHeight;
      return { position, scrollSize, clientSize, range: scrollRange(scrollSize, clientSize) };
    };

    const updateThumb = ({ position, scrollSize, clientSize }: ContentMetrics) => {
      const thumb = thumbRef.current;
      if (!thumb) {
        return;
      }
      const { size, offset } = thumbGeometry(position, scrollSize, clientSize, trackLength);
      thumb.style[isHorizontal ? 'width' : 'height'] = `${size}px`;
      thumb.style.transform = isHorizontal ? `translateX(${offset}px)` : `translateY(${offset}px)`;
    };

    const setPosition = (px: number) => {
      const before = isHorizontal ? content.scrollLeft : content.scrollTop;
      if (isHorizontal) {
        content.scrollLeft = px;
      } else {
        content.scrollTop = px;
      }
      const after = isHorizontal ? content.scrollLeft : content.scrollTop;
      // No scroll event comes when the position didn't change
      expectedPosition = after !== before ? after : null;
    };

    const measureBoxes = () => {
      const extents: MinimapExtent[] = [];
      for (const child of content.children) {
        const el = child as HTMLElement;
        extents.push({
          type: el.dataset.type as BlockType,
          bits: Number(el.dataset.bits) as BitIntResolution,
          start: isHorizontal ? el.offsetLeft : el.offsetTop,
        });
      }
      const next = boxesFromExtents(
        extents,
        isHorizontal ? content.scrollWidth : content.scrollHeight
      );
      setMeasuredBoxes(prev => (sameBoxes(prev, next) ? prev : next));
    };

    const measure = () => {
      let metrics = read();
      latestRef.current.setHasScroll(metrics.range > 0);

      const restore = restoreRef.current;
      if (restore !== undefined && metrics.range > 0) {
        setPosition(ratioToPx(restore, metrics.range));
        metrics = read();
      }

      trackLength = isHorizontal ? track.clientWidth : track.clientHeight;
      setTrackSize(trackLength);

      if (measuresChildren) {
        measureBoxes();
      }

      updateThumb(metrics);
    };

    const markUserInput = () => {
      userInputUntil = performance.now() + USER_INPUT_MS;
    };

    const handleScroll = () => {
      const metrics = read();
      updateThumb(metrics);

      const expected = expectedPosition;
      expectedPosition = null;

      // Our own restore or sync, or a scroll the user didn't make (clamping, scroll anchoring)
      if (expected !== null && Math.abs(metrics.position - expected) < 1) {
        return;
      }
      if (performance.now() > userInputUntil) {
        return;
      }

      restoreRef.current = undefined;
      latestRef.current.onScroll?.({
        px: metrics.position,
        ratio: pxToRatio(metrics.position, metrics.range),
      });
    };

    const handleDocumentPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      pointerInside = !!target && (content.contains(target) || track.contains(target));
    };

    const handleDocumentKeyDown = () => {
      if (pointerInside || content.contains(document.activeElement)) {
        markUserInput();
      }
    };

    controllerRef.current = {
      measure,
      scrollTo: px => {
        restoreRef.current = undefined;
        setPosition(px);
        const metrics = read();
        updateThumb(metrics);
        return { px: metrics.position, ratio: pxToRatio(metrics.position, metrics.range) };
      },
      markUserInput,
      read,
      trackSize: () => trackLength,
    };

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(content);
    resizeObserver.observe(track);

    // Rows added or removed, and a row's size: the vertical minimap's boxes
    let mutationObserver: MutationObserver | undefined;
    if (measuresChildren) {
      for (const child of content.children) {
        resizeObserver.observe(child);
      }
      mutationObserver = new MutationObserver(records => {
        for (const record of records) {
          record.addedNodes.forEach(node => {
            if (node instanceof Element) resizeObserver.observe(node);
          });
          record.removedNodes.forEach(node => {
            if (node instanceof Element) resizeObserver.unobserve(node);
          });
        }
        measure();
      });
      mutationObserver.observe(content, { childList: true });
    }

    const userInputs = ['wheel', 'touchstart', 'touchmove', 'pointerdown', 'focusin'] as const;
    for (const type of userInputs) {
      content.addEventListener(type, markUserInput, { passive: true });
    }
    content.addEventListener('scroll', handleScroll, { passive: true });
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
    document.addEventListener('keydown', handleDocumentKeyDown, true);

    measure();

    return () => {
      resizeObserver.disconnect();
      mutationObserver?.disconnect();
      for (const type of userInputs) {
        content.removeEventListener(type, markUserInput);
      }
      content.removeEventListener('scroll', handleScroll);
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
      document.removeEventListener('keydown', handleDocumentKeyDown, true);
      controllerRef.current = null;
    };
  }, [contentRef, isHorizontal, measuresChildren]);

  // Restore the saved position at mount and each time `restoreKey` changes
  useLayoutEffect(() => {
    restoreRef.current = latestRef.current.savedPosition ?? null;
    controllerRef.current?.measure();
  }, [restoreKey]);

  // Given boxes changed (blocks added or removed): the scroll range changed with them
  useLayoutEffect(() => {
    if (boxes) {
      controllerRef.current?.measure();
    }
  }, [boxes]);

  useImperativeHandle(ref, () => ({
    scrollTo: (px: number) => controllerRef.current?.scrollTo(px) ?? { px: 0, ratio: null },
  }));

  // Drag the thumb
  const handleThumbMouseDown = (
    e: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>
  ): void => {
    const controller = controllerRef.current;
    const metrics = controller?.read();
    const thumb = thumbRef.current;

    if (!controller || !metrics || !thumb || metrics.range <= 0) {
      return;
    }
    if ('button' in e && e.button !== 0) {
      return;
    }

    e.preventDefault();
    thumb.dataset.dragging = 'true';
    const uncover = 'button' in e ? coverForDrag(thumb, 'grabbing') : undefined;
    controller.markUserInput();

    const content = contentRef.current;
    const pointOf = (event: { clientX: number; clientY: number }) =>
      isHorizontal ? event.clientX : event.clientY;
    const startPoint = pointOf('touches' in e ? e.touches[0] : e);
    const track = controller.trackSize();
    const { size: thumbSize, offset: startOffset } = thumbGeometry(
      metrics.position,
      metrics.scrollSize,
      metrics.clientSize,
      track
    );

    const handleMove = (event: MouseEvent | TouchEvent): void => {
      // The release can be missed, outside the window or under a dialog
      if ('buttons' in event && (event.buttons & 1) === 0) {
        handleEnd();
        return;
      }
      const current = controller.read();
      if (!content || !current) {
        return;
      }
      const delta = pointOf('touches' in event ? event.touches[0] : event) - startPoint;
      const offset = Math.max(0, Math.min(track - thumbSize, startOffset + delta));
      const px = thumbOffsetToPx(offset, thumbSize, track, current.range);

      // A user scroll: its scroll event reports it
      controller.markUserInput();
      if (isHorizontal) {
        content.scrollLeft = px;
      } else {
        content.scrollTop = px;
      }
    };

    const handleEnd = (): void => {
      delete thumb.dataset.dragging;
      uncover?.();
      controller.markUserInput();
      document.removeEventListener('mousemove', handleMove);
      document.removeEventListener('mouseup', handleEnd);
      document.removeEventListener('touchmove', handleMove);
      document.removeEventListener('touchend', handleEnd);
    };

    document.addEventListener('mousemove', handleMove);
    document.addEventListener('mouseup', handleEnd);
    document.addEventListener('touchmove', handleMove, { passive: false });
    document.addEventListener('touchend', handleEnd);
  };

  // A press on the track: it jumps there, with the thumb under the pointer, and the drag goes on
  const handleTrackMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    const controller = controllerRef.current;
    const metrics = controller?.read();
    const content = contentRef.current;
    const scrollbar = scrollbarRef.current;

    if (!controller || !metrics || !content || !scrollbar || metrics.range <= 0) {
      return;
    }

    if (e.button !== 0 || thumbRef.current?.contains(e.target as Node)) {
      return;
    }

    const rect = scrollbar.getBoundingClientRect();
    const point = isHorizontal ? e.clientX - rect.left : e.clientY - rect.top;
    const px = trackPointToPx(point, controller.trackSize(), metrics.range);

    controller.markUserInput();
    if (isHorizontal) {
      content.scrollLeft = px;
    } else {
      content.scrollTop = px;
    }
    handleThumbMouseDown(e);
  };

  return {
    thumbRef,
    scrollbarRef,
    trackSize,
    isHorizontal,
    boxes: boxes ?? measuredBoxes,
    handleThumbMouseDown,
    handleTrackMouseDown,
  };
}

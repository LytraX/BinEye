import React, { useState, useRef, useEffect, useCallback, useImperativeHandle } from 'react';
import { isShortcut } from '@shared/shortcuts/shortcuts';
import { shownOnMac } from '@ui/menu/utils';
import { ownerWindowOf } from '@ui/owner-window';
import cc from 'classcat';
import styles from './flexy-scrollbar.module.scss';

/** How long the bar stays after the content's last scroll, when it shows while scrolling */
const SCROLLING_SHOWN_MS = 900;

export interface FlexyScrollbarHandle {
  ensureVisible: (
    target: HTMLElement | number,
    options?: { align?: 'start' | 'end' | 'center' | 'nearest'; behavior?: ScrollBehavior }
  ) => void;
  scrollToEnd: (behavior?: ScrollBehavior) => void;
  /**
   * Measures the content again: its scroll size changed with nothing the bar observes resizing
   * (a textarea's text)
   */
  refresh: () => void;
}

interface FlexyScrollbarProps {
  ref?: React.Ref<FlexyScrollbarHandle>;
  contentRef: React.RefObject<HTMLElement | null>;
  orientation?: 'horizontal' | 'vertical';
  size?: number;
  visibleOnHover?: boolean;
  /** Shown while the content scrolls too (a wheel, a drag, a tab scrolled into view) */
  visibleWhileScrolling?: boolean;
  /**
   * Drawn over the content's edge: the track never takes the pointer (a press there reaches the
   * content under it), and the thumb takes it only while the bar is shown
   */
  overlay?: boolean;
  /** Map vertical wheel turns to horizontal scrolling in a horizontal-only view. */
  wheelToHorizontal?: boolean;
  backgroundColor?: string;
}

export function FlexyScrollbar({
  ref,
  contentRef,
  orientation = 'horizontal',
  size = 12,
  visibleOnHover = true,
  visibleWhileScrolling = false,
  overlay = false,
  wheelToHorizontal = true,
  backgroundColor = '#202020',
}: FlexyScrollbarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isThumbHovered, setIsThumbHovered] = useState(false);
  const [isScrolling, setIsScrolling] = useState(false);
  const scrollingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hasOverflow, setHasOverflow] = useState(false);
  // Read by the wheel handler, so the listeners don't come and go with it
  const hasOverflowRef = useRef(false);
  const [thumbStyle, setThumbStyle] = useState({
    width: '0%',
    height: '0%',
    left: '0%',
    top: '0%',
  });

  const isHorizontal = orientation === 'horizontal';

  const ensureVisible = useCallback(
    (
      target: HTMLElement | number,
      options?: { align?: 'start' | 'end' | 'center' | 'nearest'; behavior?: ScrollBehavior }
    ) => {
      if (!contentRef.current) return;

      const { align = 'nearest', behavior = 'smooth' } = options || {};
      let targetElement: HTMLElement | null = null;

      // Get target element
      if (typeof target === 'number') {
        const children = Array.from(contentRef.current.children) as HTMLElement[];
        targetElement = children[target] || null;
      } else {
        targetElement = target;
      }

      if (!targetElement) return;

      const container = contentRef.current;
      const containerRect = container.getBoundingClientRect();
      const targetRect = targetElement.getBoundingClientRect();

      if (isHorizontal) {
        const targetLeft = targetRect.left - containerRect.left + container.scrollLeft;
        const targetRight = targetLeft + targetRect.width;
        const visibleLeft = container.scrollLeft;
        const visibleRight = visibleLeft + container.clientWidth;

        let scrollTo: number | undefined;

        if (align === 'start') {
          scrollTo = targetLeft;
        } else if (align === 'end') {
          scrollTo = targetRight - container.clientWidth;
        } else if (align === 'center') {
          scrollTo = targetLeft - (container.clientWidth - targetRect.width) / 2;
        } else {
          // nearest
          if (targetLeft < visibleLeft) {
            scrollTo = targetLeft;
          } else if (targetRight > visibleRight) {
            scrollTo = targetRight - container.clientWidth;
          }
        }

        if (scrollTo !== undefined) {
          container.scrollTo({ left: scrollTo, behavior });
        }
      } else {
        const targetTop = targetRect.top - containerRect.top + container.scrollTop;
        const targetBottom = targetTop + targetRect.height;
        const visibleTop = container.scrollTop;
        const visibleBottom = visibleTop + container.clientHeight;

        let scrollTo: number | undefined;

        if (align === 'start') {
          scrollTo = targetTop;
        } else if (align === 'end') {
          scrollTo = targetBottom - container.clientHeight;
        } else if (align === 'center') {
          scrollTo = targetTop - (container.clientHeight - targetRect.height) / 2;
        } else {
          // nearest
          if (targetTop < visibleTop) {
            scrollTo = targetTop;
          } else if (targetBottom > visibleBottom) {
            scrollTo = targetBottom - container.clientHeight;
          }
        }

        if (scrollTo !== undefined) {
          container.scrollTo({ top: scrollTo, behavior });
        }
      }
    },
    [contentRef, isHorizontal]
  );

  const scrollToEnd = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      if (!contentRef.current) return;

      if (isHorizontal) {
        contentRef.current.scrollTo({
          left: contentRef.current.scrollWidth,
          behavior,
        });
      } else {
        contentRef.current.scrollTo({
          top: contentRef.current.scrollHeight,
          behavior,
        });
      }
    },
    [contentRef, isHorizontal]
  );

  const updateScrollbar = useCallback(() => {
    if (!contentRef.current) return;

    const overflow = isHorizontal
      ? contentRef.current.scrollWidth > contentRef.current.clientWidth
      : contentRef.current.scrollHeight > contentRef.current.clientHeight;

    hasOverflowRef.current = overflow;
    setHasOverflow(overflow);

    if (overflow) {
      if (isHorizontal) {
        const scrollRatio =
          contentRef.current.scrollLeft /
          (contentRef.current.scrollWidth - contentRef.current.clientWidth);
        const thumbRatio = contentRef.current.clientWidth / contentRef.current.scrollWidth;

        setThumbStyle({
          width: `${thumbRatio * 100}%`,
          height: '100%',
          left: `${scrollRatio * (100 - thumbRatio * 100)}%`,
          top: '0',
        });
      } else {
        const scrollRatio =
          contentRef.current.scrollTop /
          (contentRef.current.scrollHeight - contentRef.current.clientHeight);
        const thumbRatio = contentRef.current.clientHeight / contentRef.current.scrollHeight;

        setThumbStyle({
          width: '100%',
          height: `${thumbRatio * 100}%`,
          left: '0',
          top: `${scrollRatio * (100 - thumbRatio * 100)}%`,
        });
      }
    }
  }, [contentRef, isHorizontal]);

  useImperativeHandle(
    ref,
    () => ({
      ensureVisible,
      scrollToEnd,
      refresh: updateScrollbar,
    }),
    [ensureVisible, scrollToEnd, updateScrollbar]
  );

  useEffect(() => {
    const content = contentRef.current;
    const track = trackRef.current;
    if (!content) return;

    trackRef.current?.parentElement?.setAttribute('data-flexy-scroll-container', '');

    updateScrollbar();

    const handleScroll = () => {
      updateScrollbar();
      if (!visibleWhileScrolling) return;
      setIsScrolling(true);
      if (scrollingTimer.current !== null) clearTimeout(scrollingTimer.current);
      scrollingTimer.current = setTimeout(() => setIsScrolling(false), SCROLLING_SHOWN_MS);
    };
    const handleResize = () => updateScrollbar();

    // Mouse wheel support for horizontal scrolling on content: the wheel's turn, or a trackpad's
    // sideways swipe (whichever axis moves more)
    const handleContentWheel = (e: WheelEvent) => {
      if (isHorizontal && wheelToHorizontal && hasOverflowRef.current) {
        e.preventDefault();
        e.stopPropagation();
        content.scrollLeft += Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      }
    };

    // Mouse wheel support for horizontal scrolling on track. The zoom's wheel (a trackpad's
    // pinch comes as one) isn't a scroll: it goes on to whatever zooms (a canvas around the content)
    const handleTrackWheel = (e: WheelEvent) => {
      if (!content || isShortcut(e, 'canvas.zoom', shownOnMac)) return;
      e.preventDefault();
      e.stopPropagation();
      if (isHorizontal) {
        content.scrollLeft += e.deltaY;
      } else {
        content.scrollTop += e.deltaY;
      }
    };

    // The content's own window: drawn in another window, it resizes there
    const win = ownerWindowOf(content);
    content.addEventListener('scroll', handleScroll);
    content.addEventListener('wheel', handleContentWheel, { passive: false });
    win.addEventListener('resize', handleResize);

    if (track) {
      track.addEventListener('wheel', handleTrackWheel, { passive: false });
    }

    // The overflow changes with the box's size, and with its children's sizes and count (an item
    // added, a longer title) while the box keeps its own: each child is observed, and the list
    const resizeObserver =
      typeof win.ResizeObserver === 'undefined'
        ? null
        : new win.ResizeObserver(() => {
            updateScrollbar();
          });
    const observeAll = () => {
      if (!resizeObserver) return;
      resizeObserver.disconnect();
      resizeObserver.observe(content);
      for (const child of Array.from(content.children)) resizeObserver.observe(child);
    };
    observeAll();
    const mutationObserver = new win.MutationObserver(() => {
      observeAll();
      updateScrollbar();
    });
    mutationObserver.observe(content, { childList: true });

    return () => {
      content.removeEventListener('scroll', handleScroll);
      content.removeEventListener('wheel', handleContentWheel);
      win.removeEventListener('resize', handleResize);
      if (track) {
        track.removeEventListener('wheel', handleTrackWheel);
      }
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
      // The timer that would end the scrolling state goes: the state goes with it
      if (scrollingTimer.current !== null) clearTimeout(scrollingTimer.current);
      scrollingTimer.current = null;
      setIsScrolling(false);
    };
  }, [updateScrollbar, isHorizontal, contentRef, visibleWhileScrolling, wheelToHorizontal]);

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!contentRef.current || !trackRef.current) return;

    if (e.target === trackRef.current) {
      const rect = trackRef.current.getBoundingClientRect();

      if (isHorizontal) {
        const clickRatio = (e.clientX - rect.left) / rect.width;
        contentRef.current.scrollLeft =
          clickRatio * (contentRef.current.scrollWidth - contentRef.current.clientWidth);
      } else {
        const clickRatio = (e.clientY - rect.top) / rect.height;
        contentRef.current.scrollTop =
          clickRatio * (contentRef.current.scrollHeight - contentRef.current.clientHeight);
      }
    }
  };

  const handleThumbMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);

    if (!thumbRef.current || !trackRef.current || !contentRef.current) return;

    const thumbRect = thumbRef.current.getBoundingClientRect();
    const trackRect = trackRef.current.getBoundingClientRect();
    // The drag goes on in the bar's own document
    const doc = trackRef.current.ownerDocument;

    if (isHorizontal) {
      const offsetX = e.clientX - thumbRect.left;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!contentRef.current) return;

        const trackWidth = trackRect.width;
        const thumbWidth = thumbRect.width;
        const maxThumbPos = trackWidth - thumbWidth;

        let thumbPos = moveEvent.clientX - trackRect.left - offsetX;
        thumbPos = Math.max(0, Math.min(thumbPos, maxThumbPos));

        const scrollRatio = thumbPos / maxThumbPos;
        const maxScroll = contentRef.current.scrollWidth - contentRef.current.clientWidth;
        contentRef.current.scrollLeft = scrollRatio * maxScroll;
      };

      const handleMouseUp = () => {
        setIsDragging(false);
        setIsThumbHovered(false);
        doc.removeEventListener('mousemove', handleMouseMove);
        doc.removeEventListener('mouseup', handleMouseUp);
      };

      doc.addEventListener('mousemove', handleMouseMove);
      doc.addEventListener('mouseup', handleMouseUp);
    } else {
      const offsetY = e.clientY - thumbRect.top;

      const handleMouseMove = (moveEvent: MouseEvent) => {
        if (!contentRef.current) return;

        const trackHeight = trackRect.height;
        const thumbHeight = thumbRect.height;
        const maxThumbPos = trackHeight - thumbHeight;

        let thumbPos = moveEvent.clientY - trackRect.top - offsetY;
        thumbPos = Math.max(0, Math.min(thumbPos, maxThumbPos));

        const scrollRatio = thumbPos / maxThumbPos;
        const maxScroll = contentRef.current.scrollHeight - contentRef.current.clientHeight;
        contentRef.current.scrollTop = scrollRatio * maxScroll;
      };

      const handleMouseUp = () => {
        setIsDragging(false);
        setIsThumbHovered(false);
        doc.removeEventListener('mousemove', handleMouseMove);
        doc.removeEventListener('mouseup', handleMouseUp);
      };

      doc.addEventListener('mousemove', handleMouseMove);
      doc.addEventListener('mouseup', handleMouseUp);
    }
  };

  const trackClasses = cc([
    styles.scrollbarTrack,
    hasOverflow && styles.hasOverflow,
    visibleOnHover ? styles.visibleOnHover : styles.alwaysVisible,
    isDragging && styles.dragging,
    isScrolling && styles.scrolling,
    overlay && styles.overlay,
  ]);

  const trackStyle: React.CSSProperties = isHorizontal
    ? { bottom: 0, left: 0, right: 0, height: `${size}px`, backgroundColor }
    : { top: 0, right: 0, bottom: 0, width: `${size}px`, backgroundColor };

  return (
    <div
      ref={trackRef}
      // A press on the bar never takes the focus from where it is (a search box, a text area)
      onMouseDown={e => e.preventDefault()}
      onClick={handleTrackClick}
      className={trackClasses}
      style={trackStyle}
      data-node-control
      data-flexy-scrollbar={orientation}
      data-overflow={hasOverflow || undefined}
      data-scrolling={isScrolling || undefined}
    >
      <div
        data-node-control
        ref={thumbRef}
        onMouseDown={handleThumbMouseDown}
        onMouseEnter={() => setIsThumbHovered(true)}
        onMouseLeave={() => setIsThumbHovered(false)}
        className={styles.scrollbarThumb}
        style={{
          ...thumbStyle,
          opacity: isDragging || isThumbHovered ? 1 : 0.6,
        }}
      />
    </div>
  );
}

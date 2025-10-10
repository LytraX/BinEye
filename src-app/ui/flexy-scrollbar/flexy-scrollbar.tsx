import React, { useState, useRef, useEffect, useCallback } from 'react';
import styles from './flexy-scrollbar.module.scss';

interface FlexyScrollbarProps {
  contentRef: React.RefObject<HTMLDivElement | null>;
  orientation?: 'horizontal' | 'vertical';
  size?: number;
  visibleOnHover?: boolean;
  backgroundColor?: string;
}

export function FlexyScrollbar({
  contentRef,
  orientation = 'horizontal',
  size = 12,
  visibleOnHover = true,
  backgroundColor = '#202020',
}: FlexyScrollbarProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [isThumbHovered, setIsThumbHovered] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [thumbStyle, setThumbStyle] = useState({
    width: '0%',
    height: '0%',
    left: '0%',
    top: '0%',
  });

  const isHorizontal = orientation === 'horizontal';

  const updateScrollbar = useCallback(() => {
    if (!contentRef.current) return;

    const overflow = isHorizontal
      ? contentRef.current.scrollWidth > contentRef.current.clientWidth
      : contentRef.current.scrollHeight > contentRef.current.clientHeight;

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

  useEffect(() => {
    const content = contentRef.current;
    const track = trackRef.current;
    if (!content) return;

    if (trackRef?.current) {
      trackRef.current.parentElement?.classList.add(styles.scrollContainer);
    }

    updateScrollbar();

    const handleScroll = () => updateScrollbar();
    const handleResize = () => updateScrollbar();

    // Mouse wheel support for horizontal scrolling on content
    const handleContentWheel = (e: WheelEvent) => {
      if (isHorizontal && hasOverflow) {
        e.preventDefault();
        e.stopPropagation();
        content.scrollLeft += e.deltaY;
      }
    };

    // Mouse wheel support for horizontal scrolling on track
    const handleTrackWheel = (e: WheelEvent) => {
      if (!content) return;
      e.preventDefault();
      e.stopPropagation();
      if (isHorizontal) {
        content.scrollLeft += e.deltaY;
      } else {
        content.scrollTop += e.deltaY;
      }
    };

    content.addEventListener('scroll', handleScroll);
    content.addEventListener('wheel', handleContentWheel, { passive: false });
    window.addEventListener('resize', handleResize);

    if (track) {
      track.addEventListener('wheel', handleTrackWheel, { passive: false });
    }

    return () => {
      content.removeEventListener('scroll', handleScroll);
      content.removeEventListener('wheel', handleContentWheel);
      window.removeEventListener('resize', handleResize);
      if (track) {
        track.removeEventListener('wheel', handleTrackWheel);
      }
    };
  }, [updateScrollbar, isHorizontal, hasOverflow, contentRef]);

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
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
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
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
      };

      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    }
  };

  const trackClasses = `${styles.scrollbarTrack} ${hasOverflow ? styles.hasOverflow : ''} ${visibleOnHover ? styles.visibleOnHover : styles.alwaysVisible} ${isDragging ? styles.dragging : ''}`;

  const trackStyle: React.CSSProperties = isHorizontal
    ? { bottom: 0, left: 0, right: 0, height: `${size}px`, backgroundColor }
    : { top: 0, right: 0, bottom: 0, width: `${size}px`, backgroundColor };

  return (
    <div ref={trackRef} onClick={handleTrackClick} className={trackClasses} style={trackStyle}>
      <div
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

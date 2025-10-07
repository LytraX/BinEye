import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { BitIntResolution, BlockType } from '@domain/types';
import { BlocksMinimapProps, MinimapBlockInfo } from './types';

export function useBlocksMinimapHandler({
  ref,
  contentRef,
  orientation,
  hasScroll,
  setHasScroll,
  onScroll,
}: Pick<
  BlocksMinimapProps,
  'ref' | 'contentRef' | 'orientation' | 'hasScroll' | 'setHasScroll' | 'onScroll'
>) {
  const [hovered, setHovered] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [containerSize, setContainerSize] = useState<number>(0);
  const [thumbPosition, setThumbPosition] = useState<number>(0);
  const [thumbSize, setThumbSize] = useState<number>(50);
  const [blocks, setBlocks] = useState<MinimapBlockInfo[]>([]);
  const updateMinimapFnRef = useRef<(() => void) | null>(null);
  const scrollbarRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const isHorizontal = orientation === 'horizontal';

  useImperativeHandle(ref, () => ({
    redraw: () => {
      updateMinimapFnRef.current?.();
    },
  }));

  // Update everything when content changes
  useEffect(() => {
    if (!contentRef?.current || !scrollbarRef.current) {
      return;
    }

    const content = contentRef.current;
    const scrollbar = scrollbarRef.current;

    updateMinimapFnRef.current = (): void => {
      if (!contentRef?.current || !scrollbarRef.current) {
        return;
      }

      // Get dimensions based on orientation
      const scrollDimension = isHorizontal ? content.scrollWidth : content.scrollHeight;
      const clientDimension = isHorizontal ? content.clientWidth : content.clientHeight;
      const scrollPosition = isHorizontal ? content.scrollLeft : content.scrollTop;
      const minimapDimension = isHorizontal ? scrollbar.clientWidth : scrollbar.clientHeight;

      setContainerSize(clientDimension);

      // Check if scrolling is needed
      const needsScroll = scrollDimension > clientDimension;
      setHasScroll(needsScroll);

      // Calculate thumb
      if (needsScroll) {
        const ratio = clientDimension / scrollDimension;
        const newThumbSize = Math.max(20, minimapDimension * ratio);
        const scrollRatio = scrollPosition / (scrollDimension - clientDimension || 1);
        const newThumbPosition = scrollRatio * (minimapDimension - newThumbSize);

        setThumbSize(newThumbSize);
        setThumbPosition(newThumbPosition);
      } else {
        setThumbSize(minimapDimension);
        setThumbPosition(0);
      }

      // Calculate blocks - get all direct children that are divs
      const children = content.children;
      const blockInfos: MinimapBlockInfo[] = [];

      // First, find the minimum offset to normalize positions
      let minOffset = Infinity;
      const childDivs: HTMLElement[] = [];

      // eslint-disable-next-line @typescript-eslint/prefer-for-of
      for (let i = 0; i < children.length; i++) {
        const child = children[i] as HTMLElement;

        // if (child.tagName !== 'DIV') continue;
        childDivs.push(child);

        const offset = isHorizontal ? child.offsetLeft : child.offsetTop;
        if (offset < minOffset) {
          minOffset = offset;
        }
      }

      // Now calculate positions relative to the first block
      for (let i = 0; i < childDivs.length; i++) {
        const child = childDivs[i];
        const nextChild = childDivs[i + 1];

        const bits = child.getAttribute('data-bits') as unknown as BitIntResolution;
        const type = child.getAttribute('data-type') as unknown as BlockType;

        if (isHorizontal) {
          const left = child.offsetLeft - minOffset;
          // If there's a next block, extend size to reach it, otherwise extend to the end
          const extendedWidth = nextChild
            ? nextChild.offsetLeft - child.offsetLeft
            : scrollDimension - (child.offsetLeft - minOffset);

          blockInfos.push({
            position: left / scrollDimension,
            size: extendedWidth / scrollDimension,
            bits,
            type,
          });
        } else {
          const top = child.offsetTop - minOffset;
          // If there's a next block, extend size to reach it, otherwise extend to the end
          const extendedHeight = nextChild
            ? nextChild.offsetTop - child.offsetTop
            : scrollDimension - (child.offsetTop - minOffset);

          blockInfos.push({
            position: top / scrollDimension,
            size: extendedHeight / scrollDimension,
            bits,
            type,
          });
        }
      }

      setBlocks(blockInfos);
    };

    updateMinimapFnRef.current();

    content.addEventListener('scroll', updateMinimapFnRef.current);
    window.addEventListener('resize', updateMinimapFnRef.current);

    const observer = new ResizeObserver(updateMinimapFnRef.current);
    observer.observe(content);

    const mutObserver = new MutationObserver(updateMinimapFnRef.current);
    mutObserver.observe(content, { childList: true, subtree: true, attributes: true });

    return () => {
      if (updateMinimapFnRef.current) {
        content.removeEventListener('scroll', updateMinimapFnRef.current);
        window.removeEventListener('resize', updateMinimapFnRef.current);
      }

      observer.disconnect();
      mutObserver.disconnect();
    };
  }, [contentRef, scrollbarRef, isHorizontal, setHasScroll]);

  // Handle thumb drag
  const handleThumbMouseDown = (
    e: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>
  ): void => {
    if (!hasScroll || !contentRef?.current || !scrollbarRef.current) {
      return;
    }

    e.preventDefault();
    setIsDragging(true);

    const content = contentRef.current;
    const scrollbar = scrollbarRef.current;
    const startPos = isHorizontal
      ? 'touches' in e
        ? e.touches[0].clientX
        : e.clientX
      : 'touches' in e
        ? e.touches[0].clientY
        : e.clientY;

    const startThumbPosition = thumbPosition;

    const handleMove = (e: MouseEvent | TouchEvent): void => {
      const currentPos = isHorizontal
        ? 'touches' in e
          ? e.touches[0].clientX
          : e.clientX
        : 'touches' in e
          ? e.touches[0].clientY
          : e.clientY;

      const delta = currentPos - startPos;
      const minimapDimension = isHorizontal ? scrollbar.clientWidth : scrollbar.clientHeight;
      const scrollbarSize = minimapDimension - thumbSize;
      const newThumbPosition = Math.max(0, Math.min(scrollbarSize, startThumbPosition + delta));

      const scrollDimension = isHorizontal ? content.scrollWidth : content.scrollHeight;
      const clientDimension = isHorizontal ? content.clientWidth : content.clientHeight;
      const scrollRatio = newThumbPosition / scrollbarSize;
      const newScrollPosition = scrollRatio * (scrollDimension - clientDimension);

      if (isHorizontal) {
        content.scrollLeft = newScrollPosition;
      } else {
        content.scrollTop = newScrollPosition;
      }

      onScroll?.(newScrollPosition);
    };

    const handleEnd = (): void => {
      setIsDragging(false);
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

  // Handle click on scrollbar track
  const handleScrollbarClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (!hasScroll || !contentRef?.current || !scrollbarRef.current) {
      return;
    }

    if (thumbRef.current && thumbRef.current.contains(e.target as Node)) {
      return;
    }

    const content = contentRef.current;
    const scrollbar = scrollbarRef.current;
    const scrollbarRect = scrollbar.getBoundingClientRect();
    const clickPos = isHorizontal ? e.clientX - scrollbarRect.left : e.clientY - scrollbarRect.top;
    const minimapDimension = isHorizontal ? scrollbar.clientWidth : scrollbar.clientHeight;
    const clickRatio = clickPos / minimapDimension;

    const scrollDimension = isHorizontal ? content.scrollWidth : content.scrollHeight;
    const clientDimension = isHorizontal ? content.clientWidth : content.clientHeight;
    const newScrollPosition = clickRatio * (scrollDimension - clientDimension);

    if (isHorizontal) {
      content.scrollLeft = newScrollPosition;
    } else {
      content.scrollTop = newScrollPosition;
    }
  };

  return {
    thumbRef,
    scrollbarRef,
    containerSize,
    hovered,
    setHovered,
    thumbSize,
    thumbPosition,
    isDragging,
    isHorizontal,
    blocks,
    handleThumbMouseDown,
    handleScrollbarClick,
  };
}

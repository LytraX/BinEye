import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { BitIntResolution, BlockType } from '@shared/tools/words/domain/blocks';
import {
  BlocksMinimapProps,
  MinimapBlockInfo,
  UpdateMinimapFn,
  UpdateMinimapFnSource,
} from './types';

export function useBlocksMinimapHandler({
  ref,
  contentRef,
  orientation,
  initialPosition,
  hasScroll,
  setHasScroll,
  onScroll,
  onScrollEnd,
  onUpdateScroll,
}: Pick<
  BlocksMinimapProps,
  | 'ref'
  | 'contentRef'
  | 'orientation'
  | 'initialPosition'
  | 'hasScroll'
  | 'setHasScroll'
  | 'onScroll'
  | 'onScrollEnd'
  | 'onUpdateScroll'
>) {
  const [hovered, setHovered] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [containerSize, setContainerSize] = useState<number>(0);
  const [thumbPosition, setThumbPosition] = useState<number>(0);
  const [thumbSize, setThumbSize] = useState<number>(50);
  const [blocks, setBlocks] = useState<MinimapBlockInfo[]>([]);
  const updateMinimapFnRef = useRef<UpdateMinimapFn | null>(null);
  const scrollbarRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const initialPositionRef = useRef(initialPosition);
  const isHorizontal = orientation === 'horizontal';

  useLayoutEffect(() => {
    let source: UpdateMinimapFnSource | undefined;

    if (initialPosition === null) {
      source = 'reset';
    } else if (initialPosition !== undefined) {
      initialPositionRef.current = initialPosition;
      source = 'init';
    } else {
      return;
    }

    if (updateMinimapFnRef.current) {
      updateMinimapFnRef.current({ source });
    } else {
      // If the minimap handler is not ready yet, retry after a short delay
      const timer = setInterval(() => {
        if (updateMinimapFnRef.current) {
          updateMinimapFnRef.current({ source });
          clearInterval(timer);
        }
      }, 100);

      return () => clearInterval(timer);
    }
  }, [initialPosition, orientation]);

  useImperativeHandle(ref, () => ({
    redraw: () => {
      updateMinimapFnRef.current?.();
    },
    reset: () => {
      updateMinimapFnRef.current?.({ source: 'reset' });
    },
    init: (position: number | null) => {
      initialPositionRef.current = position;
      updateMinimapFnRef.current?.({ source: 'init' });
    },
  }));

  // Update everything when content changes
  useEffect(() => {
    if (!contentRef?.current || !scrollbarRef.current) {
      return;
    }

    const content = contentRef.current;
    const scrollbar = scrollbarRef.current;

    updateMinimapFnRef.current = ({ source } = {}): void => {
      if (!contentRef?.current || !scrollbarRef.current) {
        return;
      }

      const initPos = initialPositionRef.current;
      const hasInitPos = initPos !== undefined;

      if (hasInitPos && source !== 'resize' && source !== 'init' && source !== 'reset') {
        return;
      }

      // Get dimensions based on orientation
      const scrollDimension = isHorizontal ? content.scrollWidth : content.scrollHeight;
      const clientDimension = isHorizontal ? content.clientWidth : content.clientHeight;

      if (source === 'reset') {
        if (isHorizontal) {
          content.scrollLeft = 0;
        } else {
          content.scrollTop = 0;
        }
      } else if (hasInitPos) {
        if (isHorizontal) {
          content.scrollLeft = (scrollDimension - clientDimension) * (initPos ?? 0);
        } else {
          content.scrollTop = (scrollDimension - clientDimension) * (initPos ?? 0);
        }

        initialPositionRef.current = undefined;
      }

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

        if (!hasInitPos) {
          onUpdateScroll?.(scrollRatio);
        }
      } else {
        setThumbSize(minimapDimension);
        setThumbPosition(0);
        onUpdateScroll?.(null);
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

    const handleScrollUpdate = () => {
      updateMinimapFnRef.current?.({ source: 'scroll' });
    };

    const handleResizeUpdate = () => {
      updateMinimapFnRef.current?.({ source: 'resize' });
    };

    const handleMutationUpdate = () => {
      updateMinimapFnRef.current?.({ source: 'mutation' });
    };

    content.addEventListener('scroll', handleScrollUpdate);
    window.addEventListener('resize', handleResizeUpdate);

    const observer = new ResizeObserver(handleResizeUpdate);
    observer.observe(content);

    const mutObserver = new MutationObserver(handleMutationUpdate);
    mutObserver.observe(content, { childList: true, subtree: true, attributes: true });

    return () => {
      if (updateMinimapFnRef.current) {
        content.removeEventListener('scroll', handleScrollUpdate);
        window.removeEventListener('resize', handleResizeUpdate);
      }

      observer.disconnect();
      mutObserver.disconnect();
    };
  }, [contentRef, scrollbarRef, isHorizontal, setHasScroll, onUpdateScroll]);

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

    const getScrollInfo = (e: MouseEvent | TouchEvent) => {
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

      return {
        scrollRatio,
        newScrollPosition,
        newThumbPosition,
      };
    };

    const handleMove = (e: MouseEvent | TouchEvent): void => {
      const { newScrollPosition } = getScrollInfo(e);

      if (isHorizontal) {
        content.scrollLeft = newScrollPosition;
      } else {
        content.scrollTop = newScrollPosition;
      }

      onScroll?.(newScrollPosition);
    };

    const handleEnd = (e: MouseEvent | TouchEvent): void => {
      setIsDragging(false);

      const { scrollRatio } = getScrollInfo(e);
      onScrollEnd?.(scrollRatio);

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

import { memo, useEffect, useRef, useState } from 'react';
import { Box } from '@mui/joy';
import { BlockType } from '@domain/types';
import { useBitsStore } from '@/bits/stores/bits-store';
import { MinimapBlock } from './minimap-block';

interface HorizontalMinimapScrollbarProps {
  type: BlockType;
  contentRef: React.RefObject<HTMLElement | null>;
  bits: number;
  height?: number;
  thumbColor?: string;
  thumbHoverColor?: string;
  // backgroundColor?: string;
  blockCount?: number;
  onScroll?: (position: number) => void;
}

function MinimapComponent({
  type,
  contentRef,
  bits,
  height = 23,
  thumbColor = 'rgba(100, 100, 100, 0.2)',
  thumbHoverColor = 'rgba(100, 100, 100, 0.4)',
  blockCount = 8,
  onScroll,
}: HorizontalMinimapScrollbarProps) {
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [thumbPosition, setThumbPosition] = useState<number>(0);
  const [thumbWidth, setThumbWidth] = useState<number>(50);
  const [hovered, setHovered] = useState<boolean>(false);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const scrollbarRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const sheetId = useBitsStore(state => state.sheetId);
  const hasScroll = useBitsStore(state => state.hasScroll);
  const setHasScroll = useBitsStore(state => state.setHasScroll);

  // Set up resize observer for responsive width
  useEffect(() => {
    if (!scrollbarRef.current) return;

    const scrollbarElement = scrollbarRef.current;

    const updateContainerWidth = () => {
      if (scrollbarElement && scrollbarElement.clientWidth > 0) {
        setContainerWidth(scrollbarElement.clientWidth);
      }
    };

    // Initialize width
    updateContainerWidth();

    // Create ResizeObserver
    const resizeObserver = new ResizeObserver(updateContainerWidth);
    resizeObserver.observe(scrollbarElement);

    return () => {
      resizeObserver.unobserve(scrollbarElement);
      resizeObserver.disconnect();
    };
  }, []);

  // Calculate thumb width and position based on content
  useEffect(() => {
    if (!contentRef?.current || containerWidth === 0) return;

    const updateThumbDimensions = (): void => {
      if (!contentRef?.current || containerWidth === 0) return;
      const { scrollWidth, clientWidth, scrollLeft } = contentRef.current;

      if (scrollWidth <= 0 || clientWidth <= 0) {
        return;
      }

      // Check if scrolling is needed
      const needsScroll = scrollWidth > clientWidth;
      setHasScroll(needsScroll);

      if (!needsScroll) {
        setThumbWidth(containerWidth);
        setThumbPosition(0);
        return;
      }

      const ratio = clientWidth / scrollWidth;
      const newThumbWidth = Math.max(20, containerWidth * ratio);
      const scrollRatio = scrollLeft / (scrollWidth - clientWidth || 1);
      const newThumbPosition = scrollRatio * (containerWidth - newThumbWidth);

      setThumbWidth(newThumbWidth);
      setThumbPosition(newThumbPosition);
    };

    updateThumbDimensions();

    const contentElement = contentRef.current;
    contentElement.addEventListener('scroll', updateThumbDimensions);
    window.addEventListener('resize', updateThumbDimensions);

    return () => {
      contentElement.removeEventListener('scroll', updateThumbDimensions);
      window.removeEventListener('resize', updateThumbDimensions);
    };
  }, [contentRef, containerWidth, blockCount, setHasScroll]);

  // Handle mouse down on thumb
  const handleThumbMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (!hasScroll) return;

    e.preventDefault();
    setIsDragging(true);

    const startX = e.clientX;
    const startThumbPosition = thumbPosition;

    const handleMouseMove = (e: MouseEvent): void => {
      if (!contentRef?.current) return;

      const deltaX = e.clientX - startX;
      const scrollbarWidth = containerWidth - thumbWidth;
      const newThumbPosition = Math.max(0, Math.min(scrollbarWidth, startThumbPosition + deltaX));

      // Calculate content scroll position
      const { scrollWidth, clientWidth } = contentRef.current;
      const scrollRatio = newThumbPosition / scrollbarWidth;
      const newScrollLeft = scrollRatio * (scrollWidth - clientWidth);

      contentRef.current.scrollLeft = newScrollLeft;

      onScroll?.(newScrollLeft);
    };

    const handleMouseUp = (): void => {
      setIsDragging(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  // Handle click on scrollbar track
  const handleScrollbarClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (!hasScroll || !contentRef?.current || !scrollbarRef.current) return;
    if (thumbRef.current && thumbRef.current.contains(e.target as Node)) return;

    const scrollbarRect = scrollbarRef.current.getBoundingClientRect();
    const clickX = e.clientX - scrollbarRect.left;
    const clickRatio = clickX / containerWidth;

    const { scrollWidth, clientWidth } = contentRef.current;
    const newScrollLeft = clickRatio * (scrollWidth - clientWidth);
    contentRef.current.scrollLeft = newScrollLeft;
  };

  return (
    <div
      ref={scrollbarRef}
      onClick={handleScrollbarClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'relative',
        width: '100%',
        height: hasScroll ? height : 0,
        borderTopLeftRadius: 4,
        borderTopRightRadius: 4,
        cursor: hasScroll ? 'pointer' : 'default',
        overflow: 'hidden',
      }}
    >
      <Box
        sx={{
          display: 'flex',
          flexDirection: 'row',
          position: 'absolute',
          height: '100%',
          width: '100%',
          borderBottom: '1px solid var(--control-border-color)',
        }}
      >
        {/* Create blocks based on blockCount */}
        {Array.from({ length: blockCount }).map((_, index) => (
          <MinimapBlock
            key={`minimap-${sheetId}-${bits}-block${index}`}
            type={type}
            bits={bits}
            index={index}
            blockCount={blockCount}
            containerWidth={containerWidth}
          />
        ))}
      </Box>

      {/* Scrollbar thumb - only shown when scrolling is needed */}
      {hasScroll && (
        <div
          ref={thumbRef}
          onMouseDown={handleThumbMouseDown}
          style={{
            position: 'absolute',
            width: thumbWidth,
            height: '100%',
            left: Math.round(thumbPosition),
            backgroundColor: hovered || isDragging ? thumbHoverColor : thumbColor,
            cursor: 'grab',
            transition: isDragging ? 'none' : 'background-color 0.2s',
            zIndex: 10,
          }}
        />
      )}
    </div>
  );
}

export const Minimap = memo(MinimapComponent);

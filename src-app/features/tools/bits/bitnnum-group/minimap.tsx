import { Box } from '@mui/joy';
import { useEffect, useRef, useState } from 'react';
import { MinimapBlock } from './minimap-block';
import { useBitsStore } from '../store';

interface HorizontalMinimapScrollbarProps {
  contentRef: React.RefObject<HTMLElement | null>;
  bits: number;
  height?: number;
  thumbColor?: string;
  thumbHoverColor?: string;
  // backgroundColor?: string;
  blockCount?: number;
}

export function Minimap({
  contentRef,
  bits,
  height = 50,
  thumbColor = 'rgba(128, 128, 128, 0.5)',
  thumbHoverColor = 'rgba(128, 128, 128, 0.8)',
  // backgroundColor = 'rgba(240, 240, 240, 0.5)',
  blockCount = 8,
}: HorizontalMinimapScrollbarProps) {
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [thumbPosition, setThumbPosition] = useState<number>(0);
  const [thumbWidth, setThumbWidth] = useState<number>(50);
  const [hovered, setHovered] = useState<boolean>(false);
  // const [hasScroll, setHasScroll] = useState<boolean | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const scrollbarRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const hasScroll = useBitsStore(state => state.hasScroll);
  const setHasScroll = useBitsStore(state => state.setHasScroll);

  // Set up resize observer for responsive width
  useEffect(() => {
    if (!scrollbarRef.current) return;

    const updateContainerWidth = () => {
      if (scrollbarRef.current) {
        setContainerWidth(scrollbarRef.current.clientWidth);
      }
    };

    // Initialize width
    updateContainerWidth();

    // Create ResizeObserver
    const resizeObserver = new ResizeObserver(updateContainerWidth);
    resizeObserver.observe(scrollbarRef.current);

    return () => {
      if (scrollbarRef.current) {
        resizeObserver.unobserve(scrollbarRef.current);
      }
      resizeObserver.disconnect();
    };
  }, []);

  // Calculate thumb width and position based on content
  useEffect(() => {
    if (!contentRef?.current || containerWidth === 0) return;

    const updateThumbDimensions = (): void => {
      if (!contentRef?.current || containerWidth === 0) return;
      const { scrollWidth, clientWidth, scrollLeft } = contentRef.current;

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
  }, [contentRef, containerWidth, setHasScroll]);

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
      const newThumbPosition = Math.max(
        0,
        Math.min(scrollbarWidth, startThumbPosition + deltaX)
      );

      // Calculate content scroll position
      const { scrollWidth, clientWidth } = contentRef.current;
      const scrollRatio = newThumbPosition / scrollbarWidth;
      const newScrollLeft = scrollRatio * (scrollWidth - clientWidth);

      contentRef.current.scrollLeft = newScrollLeft;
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
        width: '100%', // Make it responsive
        height: hasScroll ? height : 0,
        // backgroundColor,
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
            key={`minimap${bits}-block${index}`}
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
            backgroundColor:
              hovered || isDragging ? thumbHoverColor : thumbColor,
            // borderTopRightRadius: 4,
            // borderTopLeftRadius: 4,
            cursor: 'grab',
            transition: isDragging ? 'none' : 'background-color 0.2s',
            zIndex: 10,
          }}
        />
      )}
    </div>
  );
}

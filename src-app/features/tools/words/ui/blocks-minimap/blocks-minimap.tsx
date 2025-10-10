import { Block } from './block';
import { BlocksMinimapProps } from './types';
import { useBlocksMinimapHandler } from './use-blocks-minimap-handler';

export function BlocksMinimap({
  ref,
  contentRef,
  containerStyle,
  orientation,
  size,
  initialPosition = null,
  hasScroll,
  setHasScroll,
  rotateLabels = false,
  focusedBlockIndex = null,
  signes,
  thumbColor = 'rgba(100, 100, 100, 0.2)',
  thumbHoverColor = 'rgba(100, 100, 100, 0.4)',
  backgroundColor = 'transparent',
  onScroll,
  onScrollEnd,
  onUpdateScroll,
}: BlocksMinimapProps) {
  const {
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
  } = useBlocksMinimapHandler({
    ref,
    contentRef,
    orientation,
    initialPosition,
    hasScroll,
    setHasScroll,
    onScroll,
    onScrollEnd,
    onUpdateScroll,
  });

  return (
    <div
      ref={scrollbarRef}
      onClick={handleScrollbarClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={
        {
          position: 'relative',
          width: !hasScroll ? 0 : isHorizontal ? '100%' : size,
          height: !hasScroll ? 0 : isHorizontal ? size : '100%',
          backgroundColor,
          cursor: hasScroll ? 'pointer' : 'default',
          overflow: 'hidden',
          '--label-rotate': rotateLabels ? 'rotate(-90deg)' : 'unset',
          ...containerStyle,
        } as React.CSSProperties
      }
    >
      {/* Render blocks */}
      <div>
        {blocks.map((block, index) => (
          <Block
            key={`mminimap-block-${orientation}-${block.type}-${block.bits}-${index}`}
            style={
              {
                '--horizontal-size': isHorizontal ? `${block.size * 100}%` : '100%',
                '--horizontal-offset': isHorizontal ? `${block.position * 100}%` : 'unset',
                '--horizontal-border-width': isHorizontal ? '1px' : '0',
                '--vertical-size': isHorizontal ? '100%' : `${block.size * 100}%`,
                '--vertical-offset': isHorizontal ? 'unset' : `${block.position * 100}%`,
                '--vertical-border-width': isHorizontal ? '0' : '1px',
              } as React.CSSProperties
            }
            type={block.type}
            bits={block.bits}
            index={index}
            size={block.size * containerSize}
            blocksCount={blocks.length}
            isHorizontal={isHorizontal}
            isFocused={focusedBlockIndex === index}
            isSigned={signes?.[index]}
          />
        ))}
      </div>

      {/* Scrollbar thumb */}
      {hasScroll && (
        <div
          ref={thumbRef}
          onMouseDown={handleThumbMouseDown}
          onTouchStart={handleThumbMouseDown}
          style={{
            position: 'absolute',
            ...(isHorizontal
              ? {
                  width: thumbSize,
                  height: '100%',
                  left: thumbPosition,
                }
              : {
                  height: thumbSize,
                  width: '100%',
                  top: thumbPosition,
                }),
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

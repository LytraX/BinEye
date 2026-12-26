import { Block } from './block';
import { BlocksMinimapProps } from './types';
import { useBlocksMinimapHandler } from './use-blocks-minimap-handler';
import styles from './blocks-minimap.module.scss';
import { themeCssColor } from '@shared/theme/theme';

export function BlocksMinimap({
  ref,
  contentRef,
  containerStyle,
  orientation,
  size,
  boxes: givenBoxes,
  savedPosition = null,
  restoreKey,
  hasScroll,
  setHasScroll,
  rotateLabels = false,
  focusedBlockIndex = null,
  signs,
  thumbColor = themeCssColor('tools.words.minimap.thumb'),
  thumbHoverColor = themeCssColor('tools.words.minimap.thumbHover'),
  backgroundColor = 'transparent',
  onScroll,
}: BlocksMinimapProps) {
  const {
    thumbRef,
    scrollbarRef,
    trackSize,
    isHorizontal,
    boxes,
    handleThumbMouseDown,
    handleTrackMouseDown,
  } = useBlocksMinimapHandler({
    ref,
    contentRef,
    orientation,
    boxes: givenBoxes,
    savedPosition,
    restoreKey,
    setHasScroll,
    onScroll,
  });

  return (
    <div
      ref={scrollbarRef}
      className={styles.track}
      onMouseDown={handleTrackMouseDown}
      style={
        {
          width: !hasScroll ? 0 : isHorizontal ? '100%' : size,
          height: !hasScroll ? 0 : isHorizontal ? size : '100%',
          backgroundColor,
          cursor: hasScroll ? 'pointer' : 'default',
          '--label-rotate': rotateLabels ? 'rotate(-90deg)' : 'unset',
          '--thumb-color': thumbColor,
          '--thumb-hover-color': thumbHoverColor,
          ...containerStyle,
        } as React.CSSProperties
      }
    >
      <div>
        {boxes.map((box, index) => (
          <Block
            key={`${box.type}-${box.bits}-${index}`}
            type={box.type}
            bits={box.bits}
            index={index}
            position={box.position}
            size={box.size}
            pxSize={box.size * trackSize}
            blocksCount={boxes.length}
            isHorizontal={isHorizontal}
            isFocused={focusedBlockIndex === index}
            isSigned={signs?.[index]}
          />
        ))}
      </div>

      {/* The thumb's size and offset are set on scroll and resize, without rendering */}
      <div
        ref={thumbRef}
        className={styles.thumb}
        onMouseDown={handleThumbMouseDown}
        onTouchStart={handleThumbMouseDown}
        style={
          isHorizontal
            ? { height: '100%', display: hasScroll ? undefined : 'none' }
            : { width: '100%', display: hasScroll ? undefined : 'none' }
        }
      />
    </div>
  );
}

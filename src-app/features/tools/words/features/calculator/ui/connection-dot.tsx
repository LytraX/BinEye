import React, { useRef, useEffect, useLayoutEffect, useState } from 'react';
import {
  CalculatorConnectionPointType,
  CalculatorConnectionPointSubtype,
} from '@shared/tools/words/domain/blocks';
import { themeColor } from '@shared/theme/theme';
import cc from 'classcat';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useNodeDimensions } from '../contexts/node-dimensions-context';
import {
  PositionMode,
  AnchorAlign,
  AnchorVerticalAlign,
  AnchorOffset,
} from '../types/anchor-positioning';
import styles from './connection-dot.module.scss';

export interface ConnectionDotProps {
  id: string;
  type: CalculatorConnectionPointType;
  subType?: CalculatorConnectionPointSubtype;
  /**
   * Relative X position (0-1)
   * - 0 = left edge
   * - 1 = right edge
   * - negative values position from opposite edge (e.g., -0.25 = 75% from left, or 25% from right)
   */
  x: number;
  /**
   * Relative Y position (0-1)
   * - 0 = top edge
   * - 1 = bottom edge
   * - negative values position from opposite edge (e.g., -0.25 = 75% from top, or 25% from bottom)
   */
  y: number;
  parentWidth: number;
  parentHeight: number;
  dotRadius: number;
  isHovered?: boolean;
  isActive?: boolean;
  isInvalid?: boolean;
  spacePressed?: boolean;
  nodeId: string;
  nodeX: number;
  nodeY: number;
  label?: string;
  onMouseDown: (
    e: React.MouseEvent,
    nodeId: string,
    pointId: string,
    type: CalculatorConnectionPointType,
    label?: string
  ) => void;
  // Anchor-based positioning props
  positionMode?: PositionMode;
  anchorRef?: React.RefObject<HTMLElement | null>;
  anchorAlign?: AnchorAlign | null;
  anchorVerticalAlign?: AnchorVerticalAlign | null;
  anchorOffset?: AnchorOffset | null;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}

export const ConnectionDot: React.FC<ConnectionDotProps> = ({
  id,
  type,
  subType,
  x,
  y,
  parentWidth,
  parentHeight,
  dotRadius,
  isHovered = false,
  isActive = false,
  isInvalid = false,
  spacePressed = false,
  nodeId,
  nodeX,
  nodeY,
  label,
  onMouseDown,
  positionMode = 'relative',
  anchorRef,
  anchorAlign = 'center',
  anchorVerticalAlign = 'center',
  anchorOffset,
  containerRef,
}) => {
  const dotRef = useRef<HTMLDivElement>(null);
  const { setConnectionPointPosition } = useNodeDimensions();
  const [anchorPosition, setAnchorPosition] = useState<{ left: number; top: number } | null>(null);
  const zoom = useCalculatorStore(state => state.zoom);
  const updatePositionRef = useRef<(() => void) | null>(null);
  const anchorInitializedRef = useRef(false);

  // Determine base color based on subType or type
  const color = (() => {
    if (type === 'transmitter') {
      return themeColor('tools.words.sheets.calculator.connections.transmitter');
    }

    return subType === 'mapper'
      ? themeColor('tools.words.sheets.calculator.connections.mapper')
      : themeColor('tools.words.sheets.calculator.connections.receiver');
  })();

  // Handle negative positioning (position from opposite edge)
  const effectiveX = x < 0 ? 1 + x : x;
  const effectiveY = y < 0 ? 1 + y : y;

  const radius = isHovered ? dotRadius * 1.5 : dotRadius;
  const maxRadius = dotRadius * 1.5; // Maximum radius for consistent positioning

  // Calculate position based on mode
  let leftPx: number;
  let topPx: number;

  if (positionMode === 'anchor' && anchorRef?.current && containerRef?.current && anchorPosition) {
    // Use anchor-based positioning (hybrid: can use anchor for one axis and relative for the other)
    // Note: CSS already applies translate(-50%, -50%), so we use the anchor position directly

    // Horizontal positioning
    if (anchorAlign !== undefined && anchorAlign !== null) {
      // Use anchor position for X (CSS transform will center it)
      leftPx = anchorPosition.left;
    } else {
      // Use relative positioning for X
      leftPx = effectiveX * parentWidth;
    }

    // Vertical positioning
    if (anchorVerticalAlign !== undefined && anchorVerticalAlign !== null) {
      // Use anchor position for Y (CSS transform will center it)
      topPx = anchorPosition.top;
    } else {
      // Use relative positioning for Y
      topPx = effectiveY * parentHeight;
    }
  } else {
    // Use relative positioning (default)
    leftPx = effectiveX * parentWidth;
    topPx = effectiveY * parentHeight;
  }

  // Calculate anchor-based position
  useEffect(() => {
    if (positionMode !== 'anchor' || !anchorRef?.current || !containerRef?.current) {
      setAnchorPosition(null);
      anchorInitializedRef.current = false;
      return;
    }

    const calculateAnchorPosition = () => {
      if (!anchorRef.current || !containerRef.current) return;

      const anchorRect = anchorRef.current.getBoundingClientRect();
      const containerRect = containerRef.current.getBoundingClientRect();

      // Calculate position relative to container, adjusted for zoom
      let left = 0;
      let top = 0;

      // Horizontal alignment
      switch (anchorAlign) {
        case 'left':
          left = (anchorRect.left - containerRect.left) / zoom;
          break;
        case 'right':
          left = (anchorRect.right - containerRect.left) / zoom;
          break;
        case 'center':
        default:
          left = (anchorRect.left + anchorRect.width / 2 - containerRect.left) / zoom;
          break;
      }

      // Vertical alignment
      switch (anchorVerticalAlign) {
        case 'top':
          top = (anchorRect.top - containerRect.top) / zoom;
          break;
        case 'bottom':
          top = (anchorRect.bottom - containerRect.top) / zoom;
          break;
        case 'center':
        default:
          top = (anchorRect.top + anchorRect.height / 2 - containerRect.top) / zoom;
          break;
      }

      // Apply offset
      if (anchorOffset) {
        left += anchorOffset.x ?? 0;
        top += anchorOffset.y ?? 0;
      }

      setAnchorPosition({ left, top });

      // For anchored dots, we can calculate the world position directly without waiting for DOM
      // This eliminates the double RAF delay
      if (!anchorInitializedRef.current) {
        anchorInitializedRef.current = true;

        // Anchor coordinates are already in world space, set them directly
        setConnectionPointPosition(nodeId, id, { x: left, y: top });
      }
    };

    calculateAnchorPosition();

    // Observe anchor element size changes
    const resizeObserver = new ResizeObserver(calculateAnchorPosition);
    resizeObserver.observe(anchorRef.current);
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      resizeObserver.disconnect();
    };
  }, [
    positionMode,
    anchorRef,
    containerRef,
    anchorAlign,
    anchorVerticalAlign,
    anchorOffset,
    zoom,
    dotRadius,
    nodeId,
    id,
    setConnectionPointPosition,
  ]);

  // Store ref in a data attribute for external access
  useEffect(() => {
    if (dotRef.current) {
      dotRef.current.setAttribute('data-node-id', nodeId);
      dotRef.current.setAttribute('data-point-id', id);
    }
  }, [nodeId, id]);

  const getColor = () => {
    if (isInvalid) return themeColor('tools.words.sheets.calculator.connections.invalid');
    if (isActive) return themeColor('tools.words.sheets.calculator.connections.active');
    if (isHovered) return themeColor('tools.words.sheets.calculator.connections.hover');
    return color;
  };

  // Smart label positioning based on dot position
  const getLabelStyle = () => {
    if (!label) return {};

    const baseStyle: React.CSSProperties = {
      color: themeColor('tools.words.sheets.calculator.connections.label'),
      opacity: 0.9,
    };

    const threshold = 0.15; // Distance from edge to be considered "at edge"
    const labelOffset = 8; // Distance from dot edge to label

    // For left/right positioning, we need to account for the dot center being at maxRadius from the container edge
    const leftEdgeLabelX = maxRadius + labelOffset; // Label's left edge, to the right of dot
    const rightEdgeLabelX = maxRadius + labelOffset; // Label's right edge, to the left of dot

    // Determine horizontal position
    let horizontalStyle: React.CSSProperties = {};
    if (effectiveX < threshold) {
      // Left edge - label goes to the right of the dot
      horizontalStyle = {
        left: `${leftEdgeLabelX}px`,
      };
    } else if (effectiveX > 1 - threshold) {
      // Right edge - label goes to the left of the dot (inside the node)
      horizontalStyle = {
        right: `${rightEdgeLabelX}px`,
      };
    } else {
      // Center horizontally - label below or above
      horizontalStyle = {
        left: '50%',
        transform: 'translateX(-50%)',
      };
    }

    // Determine vertical position
    let verticalStyle: React.CSSProperties = {};
    const verticalOffset = maxRadius + labelOffset;

    // For dots on left or right edge, ALWAYS center labels vertically to avoid overlap
    if (effectiveX < threshold || effectiveX > 1 - threshold) {
      verticalStyle = {
        top: '50%',
        transform: horizontalStyle.transform
          ? `${horizontalStyle.transform} translateY(-50%)`
          : 'translateY(-50%)',
      };
    }
    // For dots not on left/right edge, use top/bottom positioning
    else if (effectiveY < threshold) {
      // Top edge - label goes below
      verticalStyle = {
        top: `${verticalOffset}px`,
      };
    } else if (effectiveY > 1 - threshold) {
      // Bottom edge - label goes above
      verticalStyle = {
        bottom: `${verticalOffset}px`,
      };
    } else {
      // Centered - default to below
      verticalStyle = {
        top: `${verticalOffset}px`,
      };
    }

    return { ...baseStyle, ...horizontalStyle, ...verticalStyle };
  };

  // Use useLayoutEffect to measure position BEFORE browser paint
  // This prevents flickering by ensuring positions are set before lines render
  useLayoutEffect(() => {
    void nodeX;
    void nodeY;
    const updatePosition = () => {
      if (!dotRef.current) return;
      const container = dotRef.current.closest('[data-calculator-container="true"]');
      if (!container) return;
      const { zoom, pan } = useCalculatorStore.getState();
      const rect = dotRef.current.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;
      const worldX = (centerX - containerRect.left - pan.x) / zoom;
      const worldY = (centerY - containerRect.top - pan.y) / zoom;
      setConnectionPointPosition(nodeId, id, { x: worldX, y: worldY });
    };

    // Store update function in ref so anchor calculation can trigger it
    updatePositionRef.current = updatePosition;

    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(updatePosition);
      if (dotRef.current) {
        resizeObserver.observe(dotRef.current);
      }
    }

    return () => {
      cancelAnimationFrame(raf);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      setConnectionPointPosition(nodeId, id, null);
      updatePositionRef.current = null;
    };
  }, [id, nodeId, x, y, parentWidth, parentHeight, nodeX, nodeY, setConnectionPointPosition]);

  return (
    <div
      ref={dotRef}
      className={styles.root}
      style={{
        left: `${leftPx}px`,
        top: `${topPx}px`,
        width: `${maxRadius * 2}px`,
        height: `${maxRadius * 2}px`,
      }}
    >
      {/* Actual dot (circle or diamond) */}
      <div
        onMouseDown={e => {
          e.stopPropagation();
          e.preventDefault();
          onMouseDown(e, nodeId, id, type, label);
        }}
        className={cc([styles.dot, subType === 'mapper' && styles.diamond])}
        style={{
          width: `${radius * 2}px`,
          height: `${radius * 2}px`,
          backgroundColor: getColor(),
          cursor: spacePressed ? 'grab' : 'crosshair',
        }}
      />
      {/* Label pinned to fixed container */}
      {label && (
        <span className={styles.label} style={getLabelStyle()}>
          {label}
        </span>
      )}
    </div>
  );
};

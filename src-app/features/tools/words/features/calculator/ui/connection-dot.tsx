import React, { useRef, useEffect } from 'react';
import { CalculatorConnectionPointType } from '@shared/tools/words/domain/blocks';
import { themeColor } from '@shared/theme/theme';
import { useCalculatorStore } from '@/words/stores/calculator-store';
import { useNodeDimensions } from '../contexts/node-dimensions-context';
import styles from './connection-dot.module.scss';

export interface ConnectionDotProps {
  id: string;
  type: CalculatorConnectionPointType;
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
}

export const ConnectionDot: React.FC<ConnectionDotProps> = ({
  id,
  type,
  x,
  y,
  parentWidth,
  parentHeight,
  dotRadius,
  isHovered = false,
  isActive = false,
  spacePressed = false,
  nodeId,
  nodeX,
  nodeY,
  label,
  onMouseDown,
}) => {
  const dotRef = useRef<HTMLDivElement>(null);
  const { setConnectionPointPosition } = useNodeDimensions();

  const color =
    type === 'transmitter'
      ? themeColor('tools.words.sheets.calculator.connections.transmitter')
      : themeColor('tools.words.sheets.calculator.connections.receiver');

  // Handle negative positioning (position from opposite edge)
  const effectiveX = x < 0 ? 1 + x : x;
  const effectiveY = y < 0 ? 1 + y : y;

  const leftPx = effectiveX * parentWidth;
  const topPx = effectiveY * parentHeight;

  // Store ref in a data attribute for external access
  useEffect(() => {
    if (dotRef.current) {
      dotRef.current.setAttribute('data-node-id', nodeId);
      dotRef.current.setAttribute('data-point-id', id);
    }
  }, [nodeId, id]);

  const radius = isHovered ? dotRadius * 1.5 : dotRadius;
  const maxRadius = dotRadius * 1.5; // Maximum radius for consistent positioning

  const getColor = () => {
    if (isActive) return themeColor('tools.words.sheets.calculator.connections.active');
    if (isHovered) return themeColor('tools.words.sheets.calculator.connection.hover');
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
    const offset = maxRadius + 8; // Distance from dot center (use max radius for pinned position)

    // Determine horizontal position
    let horizontalStyle: React.CSSProperties = {};
    if (effectiveX < threshold) {
      // Left edge - label goes to the right
      horizontalStyle = {
        left: `${offset}px`,
        transform: 'translateY(-50%)',
      };
    } else if (effectiveX > 1 - threshold) {
      // Right edge - label goes to the left
      horizontalStyle = {
        right: `${offset}px`,
        transform: 'translateY(-50%)',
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
    if (effectiveY < threshold) {
      // Top edge - label goes below
      verticalStyle = {
        top: `${offset}px`,
      };
    } else if (effectiveY > 1 - threshold) {
      // Bottom edge - label goes above
      verticalStyle = {
        bottom: `${offset}px`,
      };
    } else if (effectiveX < threshold || effectiveX > 1 - threshold) {
      // On left or right edge - center vertically
      verticalStyle = {
        top: '50%',
      };
    } else {
      // Centered - default to below
      verticalStyle = {
        top: `${offset}px`,
      };
    }

    return { ...baseStyle, ...horizontalStyle, ...verticalStyle };
  };

  useEffect(() => {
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
      {/* Actual dot circle */}
      <div
        onMouseDown={e => {
          e.stopPropagation();
          e.preventDefault();
          onMouseDown(e, nodeId, id, type, label);
        }}
        className={styles.dot}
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

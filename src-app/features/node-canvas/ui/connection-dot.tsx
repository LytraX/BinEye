import React from 'react';
import { useTranslation } from '@i18n';
import { themeColor } from '@shared/theme/theme';
import cc from 'classcat';
import type { PortDescription, PortGlyph, PortSubtype, PortType } from '../geometry/ports';
import styles from './connection-dot.module.scss';

/**
 * A list's outline (task 131 fix 1): around the port's own glyph, centred on it, the same shape in
 * the same colour, `LIST_OUTLINE.gap` px of the node's ground between them and `width` px wide.
 * Whole pixels, so it's crisp at 100 % and 200 %. Drawn as `box-shadow` spreads with no offset:
 * they follow the glyph's shape (a circle's radius, a square's corners, a diamond's rotation) and
 * never take room, so the anchor, the hit area and where wires attach don't move.
 */
export const LIST_OUTLINE = { gap: 1, width: 1 } as const;

/** The outline's `box-shadow`: the gap in the node's ground, then the outline */
export function listOutlineShadow(color: string): string {
  const { gap, width } = LIST_OUTLINE;
  return `0 0 0 ${gap}px var(--node-background-color), 0 0 0 ${gap + width}px ${color}`;
}

export interface ConnectionDotProps {
  id: string;
  type: PortType;
  subType?: PortSubtype;
  /** The dot's shape; a circle by default (a mapper's: a diamond) */
  glyph?: PortGlyph;
  /** An outline only (a port that may be wired and isn't) */
  hollow?: boolean;
  /** A list (task 131): an outline of the same shape around the glyph, centred (task 131 fix 1) */
  stacked?: boolean;
  /** Dot center inside the node body, in CSS px (from the engine's measured layout) */
  left: number;
  top: number;
  /** Effective relative X (0-1) of the port, used for label placement */
  relX: number;
  /** Relative Y from the port definition (negative = from bottom), used for label placement */
  y?: number;
  dotRadius: number;
  isHovered?: boolean;
  isActive?: boolean;
  isInvalid?: boolean;
  spacePressed?: boolean;
  nodeId: string;
  label?: string;
  /** The port's long name, shown as the dot's tooltip */
  description?: PortDescription;
  /** The tooltip shown instead while the port is invalid */
  invalidDescription?: PortDescription;
  onMouseDown: (
    e: React.MouseEvent,
    nodeId: string,
    pointId: string,
    type: PortType,
    label?: string
  ) => void;
}

const LABEL_EDGE_THRESHOLD = 0.15; // Distance from edge to be considered "at edge"
const LABEL_OFFSET = 8; // Distance from dot edge to label

function ConnectionDotComponent({
  id,
  type,
  subType,
  glyph,
  hollow = false,
  stacked = false,
  left,
  top,
  relX,
  y = 0.5,
  dotRadius,
  isHovered = false,
  isActive = false,
  isInvalid = false,
  spacePressed = false,
  nodeId,
  label,
  description,
  invalidDescription,
  onMouseDown,
}: ConnectionDotProps) {
  const { t } = useTranslation();
  const radius = isHovered ? dotRadius * 1.5 : dotRadius;
  const maxRadius = dotRadius * 1.5; // Maximum radius for consistent positioning
  const relY = y < 0 ? 1 + y : y;
  // An invalid port shows its own tooltip ("Division by zero"), not the port's usual name
  const tooltip = (isInvalid ? invalidDescription : undefined) ?? description;

  const getColor = () => {
    if (isInvalid) return themeColor('nodeCanvas.connections.invalid');
    if (isActive) return themeColor('nodeCanvas.connections.active');
    if (isHovered) return themeColor('nodeCanvas.connections.hover');
    if (type === 'transmitter') {
      return themeColor('nodeCanvas.connections.transmitter');
    }
    return subType === 'mapper'
      ? themeColor('nodeCanvas.connections.mapper')
      : themeColor('nodeCanvas.connections.receiver');
  };

  // Place the label beside dots on the left/right edges, otherwise above/below
  const getLabelStyle = (): React.CSSProperties => {
    const style: React.CSSProperties = {
      color: themeColor('nodeCanvas.connections.label'),
      opacity: 0.9,
    };
    const edgeOffset = maxRadius + LABEL_OFFSET;
    const atLeft = relX < LABEL_EDGE_THRESHOLD;
    const atRight = relX > 1 - LABEL_EDGE_THRESHOLD;

    if (atLeft || atRight) {
      return {
        ...style,
        ...(atLeft ? { left: `${edgeOffset}px` } : { right: `${edgeOffset}px` }),
        top: '50%',
        transform: 'translateY(-50%)',
      };
    }

    return {
      ...style,
      left: '50%',
      transform: 'translateX(-50%)',
      ...(relY > 1 - LABEL_EDGE_THRESHOLD
        ? { bottom: `${edgeOffset}px` }
        : { top: `${edgeOffset}px` }),
    };
  };

  return (
    <div
      className={styles.root}
      data-node-id={nodeId}
      data-point-id={id}
      title={tooltip ? t(tooltip.key, tooltip.values ?? {}) : undefined}
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${maxRadius * 2}px`,
        height: `${maxRadius * 2}px`,
      }}
    >
      <div
        onMouseDown={e => {
          e.stopPropagation();
          e.preventDefault();
          onMouseDown(e, nodeId, id, type, label);
        }}
        className={cc([
          styles.dot,
          (glyph === 'diamond' || (glyph === undefined && subType === 'mapper')) && styles.diamond,
          (glyph === 'square' || glyph === 'hollowSquare' || glyph === 'framedSquare') &&
            styles.square,
        ])}
        style={{
          width: `${radius * 2}px`,
          height: `${radius * 2}px`,
          // A hollow dot is its colour's outline on the node's own background (as a hollow square is)
          ...(glyph === 'framedSquare'
            ? {
                // A record (task 120): the hollow square's ring with a filled square inside
                background: `linear-gradient(${getColor()}, ${getColor()}) center / 40% 40% no-repeat, var(--node-background-color)`,
                borderColor: getColor(),
              }
            : hollow || glyph === 'hollowSquare'
              ? { backgroundColor: 'var(--node-background-color)', borderColor: getColor() }
              : { backgroundColor: getColor() }),
          // A list: the glyph's outline around it, centred (listOutlineShadow)
          ...(stacked ? { boxShadow: listOutlineShadow(getColor()) } : {}),
          cursor: spacePressed ? 'grab' : 'crosshair',
        }}
      />
      {label && (
        <span className={styles.label} style={getLabelStyle()}>
          {label}
        </span>
      )}
    </div>
  );
}

export const ConnectionDot = React.memo(ConnectionDotComponent);

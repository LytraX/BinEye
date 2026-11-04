import React from 'react';
import { useTranslation } from '@i18n';
import {
  CalculatorConnectionPointType,
  CalculatorConnectionPointSubtype,
} from '@shared/tools/words/domain/nodes';
import { themeColor } from '@shared/theme/theme';
import cc from 'classcat';
import type { PortDescription } from '../helpers/connection-helpers';
import styles from './connection-dot.module.scss';

export interface ConnectionDotProps {
  id: string;
  type: CalculatorConnectionPointType;
  subType?: CalculatorConnectionPointSubtype;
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
    type: CalculatorConnectionPointType,
    label?: string
  ) => void;
}

const LABEL_EDGE_THRESHOLD = 0.15; // Distance from edge to be considered "at edge"
const LABEL_OFFSET = 8; // Distance from dot edge to label

function ConnectionDotComponent({
  id,
  type,
  subType,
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
    if (isInvalid) return themeColor('tools.words.sheets.calculator.connections.invalid');
    if (isActive) return themeColor('tools.words.sheets.calculator.connections.active');
    if (isHovered) return themeColor('tools.words.sheets.calculator.connections.hover');
    if (type === 'transmitter') {
      return themeColor('tools.words.sheets.calculator.connections.transmitter');
    }
    return subType === 'mapper'
      ? themeColor('tools.words.sheets.calculator.connections.mapper')
      : themeColor('tools.words.sheets.calculator.connections.receiver');
  };

  // Place the label beside dots on the left/right edges, otherwise above/below
  const getLabelStyle = (): React.CSSProperties => {
    const style: React.CSSProperties = {
      color: themeColor('tools.words.sheets.calculator.connections.label'),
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
        className={cc([styles.dot, subType === 'mapper' && styles.diamond])}
        style={{
          width: `${radius * 2}px`,
          height: `${radius * 2}px`,
          backgroundColor: getColor(),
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

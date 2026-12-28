import React from 'react';
import { useTranslation } from '@i18n';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { themeCssColor } from '@shared/theme/theme';
import { parseRgb } from '@utils/color/parse';
import { drawnColor, useThemeMode } from '@ui/theme-mode';
import cc from 'classcat';
import {
  twinPortId,
  type PortDescription,
  type PortGlyph,
  type PortSubtype,
  type PortType,
} from '@shared/domain/ports';
import styles from './connection-dot.module.scss';

/**
 * A list's outline: around the port's own glyph, centred on it, the same shape in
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

/**
 * How strong a free port is drawn: its colour's share in a mix with
 * the node's ground, for the fill, the ring and the list outline alike; a wired one is its colour.
 * Opaque either way: nothing behind a port (the node's border, a wire) shows through it, as it did
 * with opacity. Shape and fill are the port's type, never its state (UI.md "Ports").
 */
export const FREE_STRENGTH = 0.55;

/**
 * `color` mixed with `ground`, `share` of it (0-1), as an opaque colour: computed in the mode that's
 * shown when both have a plain value (any WebView draws it), else CSS `color-mix` on the node's
 * ground
 */
export function mixWithGround(color: string, ground: string | undefined, share: number): string {
  const a = parseRgb(drawnColor(color));
  const b = ground ? parseRgb(drawnColor(ground)) : null;
  if (a && b) {
    const [r, g, bl] = a.map((v, i) => Math.round(v * share + b[i] * (1 - share)));
    return `rgb(${r}, ${g}, ${bl})`;
  }
  return `color-mix(in srgb, ${color} ${Math.round(share * 100)}%, ${ground ?? 'var(--node-background-color)'})`;
}

/** A port's colour: its side (an input pink, an output blue, a mapper's own), or its drag state */
export function portColor(
  type: PortType,
  subType?: PortSubtype,
  state: { invalid?: boolean; active?: boolean; hovered?: boolean } = {}
): string {
  if (state.invalid) return themeCssColor('nodeCanvas.connections.invalid');
  if (state.active) return themeCssColor('nodeCanvas.connections.active');
  if (state.hovered) return themeCssColor('nodeCanvas.connections.hover');
  if (type === 'transmitter') return themeCssColor('nodeCanvas.connections.transmitter');
  return subType === 'mapper'
    ? themeCssColor('nodeCanvas.connections.mapper')
    : themeCssColor('nodeCanvas.connections.receiver');
}

/** The ground between a record's ring and its square, on each side, in CSS px */
const framedGap = (radius: number, ring: number): number => Math.max(2, (radius - ring) * 0.6);

export interface PortShapeProps {
  type: PortType;
  subType?: PortSubtype;
  /** The shape; a circle by default */
  glyph?: PortGlyph;
  /** A list: the glyph's outline around it */
  stacked?: boolean;
  /** Full strength when wired, faded (`FREE_STRENGTH`) when free; full by default */
  wired?: boolean;
  /** The ground a faded port's colour is mixed with: the node's */
  ground?: string;
  /** The shape's radius, in CSS px */
  radius: number;
  /** The edge's width (a hollow or framed square's ring), in CSS px */
  ring?: number;
  /** The colour in place of the side's (a dragged wire's hover, active, invalid) */
  color?: string;
  /** On a node, centred on its port's anchor; else in a line (the picker, the legend) */
  placement?: 'placed' | 'inline';
  title?: string;
  cursor?: React.CSSProperties['cursor'];
  onMouseDown?: (e: React.MouseEvent<HTMLDivElement>) => void;
}

/**
 * A port's shape: the one component that draws a port, on a node, in the picker's
 * signatures and in the canvas's legend. The shape and fill are the type, the outline a list, the
 * colour the side, the strength wired or free.
 */
export function PortShape({
  type,
  subType,
  glyph,
  stacked = false,
  wired = true,
  ground,
  radius,
  ring = 2,
  color,
  placement = 'inline',
  title,
  cursor,
  onMouseDown,
}: PortShapeProps) {
  // The mix is of the mode that's shown: worked out again when that changes
  useThemeMode();
  const side = color ?? portColor(type, subType);
  const c = wired ? side : mixWithGround(side, ground, FREE_STRENGTH);
  const diamond = glyph === 'diamond';
  const square = glyph !== undefined && glyph !== 'circle' && !diamond;
  return (
    <div
      onMouseDown={onMouseDown}
      data-node-control={onMouseDown ? '' : undefined}
      title={title}
      data-port-glyph={glyph ?? 'circle'}
      data-port-side={type}
      data-port-stacked={stacked ? '' : undefined}
      data-port-wired={wired ? '' : undefined}
      // The colour it's drawn in (its fill, or its ring), for the checks
      data-port-color={c}
      className={cc([
        styles.dot,
        placement === 'placed' ? styles.placed : styles.inline,
        diamond && styles.diamond,
        square && styles.square,
      ])}
      style={{
        width: `${radius * 2}px`,
        height: `${radius * 2}px`,
        borderWidth: `${ring}px`,
        // Text is a ring in the colour on the node's own ground, a record the ring with a filled
        // square inside, an image the ring with its lower half filled, every other type filled
        ...(glyph === 'halfSquare'
          ? {
              background: `linear-gradient(transparent 50%, ${c} 50%), var(--node-background-color)`,
              borderColor: c,
            }
          : glyph === 'hollowSquare' || glyph === 'framedSquare'
            ? { backgroundColor: 'var(--node-background-color)', borderColor: c }
            : { backgroundColor: c }),
        // A list: the glyph's outline around it, centred (listOutlineShadow); it fades with it
        ...(stacked ? { boxShadow: listOutlineShadow(c) } : {}),
        ...(cursor ? { cursor } : {}),
      }}
    >
      {glyph === 'framedSquare' && (
        <span
          className={styles.framed}
          data-export="fill"
          style={{ backgroundColor: c, borderWidth: `${framedGap(radius, ring)}px` }}
        />
      )}
    </div>
  );
}

export interface ConnectionDotProps {
  id: string;
  type: PortType;
  subType?: PortSubtype;
  /** The dot's shape; a circle by default */
  glyph?: PortGlyph;
  /** Whether a wire is on the port: full strength when wired (the default), faded when free */
  wired?: boolean;
  /** The node's ground, a faded port's colour is mixed with */
  ground?: string;
  /** A list: an outline of the same shape around the glyph, centred */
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
  /**
   * The tooltip in words, in place of `description` (a tool's own), asked
   * by the port's id when the pointer reaches the dot, so it says what's wired then
   */
  hover?: (portId: string) => string | undefined;
  showHoverHint?: boolean;
  /**
   * The port's twin socket (on the node's top or bottom edge): a press starts from `twinPortId`
   * of the port; its tooltip and everything else are the port's
   */
  twin?: boolean;
  /** The pointer is on the port's other socket: drawn lit, as the link between them */
  isLinked?: boolean;
  /** The pointer reached (`true`) or left the dot: the node links its two sockets */
  onLinkChange?: (portId: string, on: boolean) => void;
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
  wired = true,
  ground,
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
  hover,
  showHoverHint,
  twin = false,
  isLinked = false,
  onLinkChange,
  onMouseDown,
}: ConnectionDotProps) {
  const { t } = useTranslation();
  const radius = isHovered ? dotRadius * 1.5 : dotRadius;
  const maxRadius = dotRadius * 1.5; // Maximum radius for consistent positioning
  const relY = y < 0 ? 1 + y : y;
  const tooltip = description ? t(description.key, description.values ?? {}) : undefined;
  // The words when the pointer arrives, before the browser shows the title
  const onMouseEnter =
    (hover && !showHoverHint) || onLinkChange
      ? (e: React.MouseEvent<HTMLDivElement>) => {
          onLinkChange?.(id, true);
          if (!hover || showHoverHint) return;
          const words = hover(id) || tooltip;
          if (words) e.currentTarget.title = words;
        }
      : undefined;
  const onMouseLeave = onLinkChange ? () => onLinkChange(id, false) : undefined;
  const lit = isHovered || isLinked;

  // Place the label beside dots on the left/right edges, otherwise above/below
  const getLabelStyle = (): React.CSSProperties => {
    const style: React.CSSProperties = {
      color: themeCssColor('nodeCanvas.connections.label'),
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
      data-socket={twin ? 'twin' : undefined}
      data-linked={isLinked ? '' : undefined}
      title={showHoverHint ? undefined : tooltip}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{
        left: `${left}px`,
        top: `${top}px`,
        width: `${maxRadius * 2}px`,
        height: `${maxRadius * 2}px`,
      }}
    >
      <PortShape
        type={type}
        subType={subType}
        glyph={glyph}
        stacked={stacked}
        // A dragged wire over a free port lights it at full strength: it's the drop's target
        wired={wired || lit || isActive || isInvalid}
        ground={ground}
        radius={radius}
        color={portColor(type, subType, {
          invalid: isInvalid,
          active: isActive,
          hovered: lit,
        })}
        placement="placed"
        cursor={spacePressed ? 'grab' : 'crosshair'}
        onMouseDown={e => {
          e.stopPropagation();
          e.preventDefault();
          onMouseDown(e, nodeId, twin ? twinPortId(id) : id, type, label);
        }}
      />
      {showHoverHint && (
        <HoverHint
          hint={() => hover?.(id) || tooltip || null}
          disabled={spacePressed || isHovered}
        />
      )}
      {label && (
        <span className={styles.label} style={getLabelStyle()}>
          {label}
        </span>
      )}
    </div>
  );
}

export const ConnectionDot = React.memo(ConnectionDotComponent);

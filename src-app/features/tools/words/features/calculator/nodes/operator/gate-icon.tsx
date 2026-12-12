import React, { ComponentType } from 'react';
import { BitOperation, BitOperations } from '@shared/domain/blocks';

/**
 * The gate, shift and composite icons (GATES.md, "Gate icons" and "Built-in composites"):
 * ANSI/IEEE 91 distinctive shapes for the gates, three bit cells under an arrow for the shifts
 * and rotates, a Σ box for the adders and a trapezoid for the multiplexer.
 *
 * They keep the export walker's rules (GATES.md, "Implementation form, and the export"): strokes
 * are `currentColor`, the body fill is the root's CSS `fill` with per-shape attributes, the stroke
 * settings are attributes on a child `<g>`, and there are no classes, no `var()` and no `<text>`
 */

const GATES = {
  [BitOperations.BitwiseAnd]: { shape: 'and', xor: false, inverted: false },
  [BitOperations.BitwiseOr]: { shape: 'or', xor: false, inverted: false },
  [BitOperations.BitwiseXor]: { shape: 'or', xor: true, inverted: false },
  [BitOperations.BitwiseNot]: { shape: 'not', xor: false, inverted: true },
  [BitOperations.BitwiseNand]: { shape: 'and', xor: false, inverted: true },
  [BitOperations.BitwiseNor]: { shape: 'or', xor: false, inverted: true },
  [BitOperations.BitwiseXnor]: { shape: 'or', xor: true, inverted: true },
} as const;

/** The bit cells, left to right: `on` is filled (a set bit, or a copy of the sign bit coming in) */
const SHIFTS = {
  [BitOperations.ShiftLeft]: { arrow: 'left', cells: ['on', 'on', 'off'] },
  [BitOperations.ShiftRight]: { arrow: 'right', cells: ['on', 'on', 'off'] },
  [BitOperations.ShiftRightUnsigned]: { arrow: 'right', cells: ['off', 'on', 'off'] },
  [BitOperations.RotateLeft]: { arrow: 'rotate-left', cells: ['on', 'off', 'on'] },
  [BitOperations.RotateRight]: { arrow: 'rotate-right', cells: ['on', 'off', 'on'] },
} as const;

/**
 * The composites' icons (GATES.md, "Built-in composites"): `HA` and `FA` the box with a Σ drawn
 * as a path, `MUX` the trapezoid. The pins sit at the node's dot positions; the dots on the body
 * already show the input count, as for the gates
 */
const COMPOSITES = {
  [BitOperations.HalfAdder]: { shape: 'adder', left: [-8, 8], right: [-8, 8] },
  [BitOperations.FullAdder]: { shape: 'adder', left: [-12, 0, 12], right: [-8, 8] },
  [BitOperations.Mux]: { shape: 'mux', left: [-8, 8], right: [0] },
} as const;

type GateKind = keyof typeof GATES;
type ShiftKind = keyof typeof SHIFTS;
type CompositeKind = keyof typeof COMPOSITES;
export type GateIconKind = GateKind | ShiftKind | CompositeKind;

/** Where the icon is drawn: the node body's corner, or a sidebar entry */
export type GateIconSize = 'corner' | 'menu';

/** The outline's opacity, chosen by eye against 1.0 and 0.5 (GATES.md, "Colour and opacity") */
export const GATE_ICON_STROKE_OPACITY = 0.75;

/** The operations with an icon; every other operation has none */
export function gateIconKind(operation: BitOperation): GateIconKind | null {
  return operation in GATES || operation in SHIFTS || operation in COMPOSITES
    ? (operation as GateIconKind)
    : null;
}

const isGate = (kind: GateIconKind): kind is GateKind => kind in GATES;

const isComposite = (kind: GateIconKind): kind is CompositeKind => kind in COMPOSITES;

// Gate drawings in base units: a body 40 tall, its back at x = 0 and its centre at y = 0, two
// inputs 16 apart (one on NOT). The dots on the node already show the input count
const BODY = 40;
const PITCH = 16;
const PIN = 6;
const OUT_PIN = 5;
const MARGIN = 2;
const BUBBLE = 4;
const XOR_GAP = 6;

const SHAPES = {
  and: { d: 'M0,-20 H20 A20,20 0 0 1 20,20 H0 Z', tip: 40 },
  or: { d: 'M0,-20 H8 Q34,-20 44,0 Q34,20 8,20 H0 Q12,0 0,-20 Z', tip: 44 },
  not: { d: 'M0,-16 L28,0 L0,16 Z', tip: 28 },
} as const;

/** The gate drawings' scale and stroke (GATES.md, "Sizes"), in base units */
const GATE_SCALES: Record<GateIconSize, { scale: number; strokeWidth: number }> = {
  corner: { scale: 0.45, strokeWidth: 3.2 },
  menu: { scale: 0.36, strokeWidth: 3.5 },
};

// The shift and rotate icons are drawn in a 28 x 20 box, at its own size in the corner
const SHIFT_BOX = { width: 28, height: 20 };
const SHIFT_SCALES: Record<GateIconSize, number> = { corner: 1, menu: 0.75 };
const SHIFT_STROKE = 1.6;

// The composites are centred on the origin like the gates, in one 44 x 44 base-unit square: a
// body or trapezoid 40 tall with pins 6 long, the same margin as a gate's viewBox
const COMPOSITE_VIEW = 44;

const round = (n: number) => +n.toFixed(2);

/** The input pins' y, and where each meets the back of the shape (the OR back is a curve) */
function inputPins(kind: GateKind) {
  const { shape } = GATES[kind];
  const ys = shape === 'not' ? [0] : [-PITCH / 2, PITCH / 2];
  return ys.map(y => {
    if (shape !== 'or') return { y, backX: 0 };
    const t = (y + BODY / 2) / BODY;
    return { y, backX: round(24 * t * (1 - t)) };
  });
}

/** Where the output pin starts: the tip of the shape, or of its bubble */
function outputX(kind: GateKind) {
  const { shape, xor, inverted } = GATES[kind];
  return SHAPES[shape].tip + (xor ? XOR_GAP : 0) + (inverted ? 2 * BUBBLE : 0);
}

/** The icon's viewBox, and its size on screen in CSS px at 100% zoom */
export function gateIconGeometry(kind: GateIconKind, size: GateIconSize) {
  if (!isGate(kind)) {
    if (isComposite(kind)) {
      const { scale, strokeWidth } = GATE_SCALES[size];
      return {
        viewBox: [-COMPOSITE_VIEW / 2, -COMPOSITE_VIEW / 2, COMPOSITE_VIEW, COMPOSITE_VIEW],
        width: round(COMPOSITE_VIEW * scale),
        height: round(COMPOSITE_VIEW * scale),
        strokeWidth,
      };
    }
    return {
      viewBox: [0, 0, SHIFT_BOX.width, SHIFT_BOX.height],
      width: SHIFT_BOX.width * SHIFT_SCALES[size],
      height: SHIFT_BOX.height * SHIFT_SCALES[size],
      strokeWidth: SHIFT_STROKE,
    };
  }
  const { scale, strokeWidth } = GATE_SCALES[size];
  const top = -BODY / 2 - MARGIN;
  const viewBox = [-PIN, top, outputX(kind) + OUT_PIN + PIN, -2 * top];
  return {
    viewBox,
    width: round(viewBox[2] * scale),
    height: round(viewBox[3] * scale),
    strokeWidth,
  };
}

const GateDrawing: React.FC<{ kind: GateKind }> = ({ kind }) => {
  const { shape, xor, inverted } = GATES[kind];
  const dx = xor ? XOR_GAP : 0;
  const tip = SHAPES[shape].tip + dx;
  const end = outputX(kind);
  const pins = inputPins(kind)
    .map(({ y, backX }) => `M${-PIN},${y} H${backX}`)
    .join(' ');

  return (
    <>
      <path d={SHAPES[shape].d} transform={`translate(${dx},0)`} fillOpacity={0.35} />
      {xor && <path d="M0,-20 Q12,0 0,20" fill="none" />}
      {inverted && <circle cx={tip + BUBBLE} cy={0} r={BUBBLE} fill="none" />}
      <path d={`${pins} M${end},0 H${end + OUT_PIN}`} fill="none" />
    </>
  );
};

const ARROWS = {
  left: 'M24,4.5 H5 M8,1.5 L5,4.5 L8,7.5',
  right: 'M4,4.5 H23 M20,1.5 L23,4.5 L20,7.5',
  'rotate-left': 'M5,8.5 V3 H23 V7.5 M20.5,5.25 L23,7.75 L25.5,5.25',
  'rotate-right': 'M23,8.5 V3 H5 V7.5 M2.5,5.25 L5,7.75 L7.5,5.25',
} as const;

const ShiftDrawing: React.FC<{ kind: ShiftKind }> = ({ kind }) => {
  const { arrow, cells } = SHIFTS[kind];
  return (
    <>
      <path d={ARROWS[arrow]} fill="none" />
      {cells.map((cell, i) => (
        <rect
          key={i}
          x={2 + i * 9}
          y={10.5}
          width={6}
          height={6.5}
          rx={1}
          fill={cell === 'on' ? 'currentColor' : 'none'}
        />
      ))}
    </>
  );
};

// The adders' box, tinted like the gate bodies, with the Σ inside drawn as a path — rule 5 of
// "Implementation form" forbids `<text>`, and the export copies only strokes and fills
const SIGMA = 'M5,-9 H-5 L0,0 L-5,9 H5';
// The MUX trapezoid: the tall left edge carries the data pins, the short right one the output;
// the stub below the bottom edge is SEL (GATES.md, "Multiplexer")
const TRAPEZOID = 'M-16,-20 L16,-10 L16,10 L-16,20 Z';

const CompositeDrawing: React.FC<{ kind: CompositeKind }> = ({ kind }) => {
  const { shape, left, right } = COMPOSITES[kind];
  const pins = [
    ...left.map(y => `M${-COMPOSITE_VIEW / 2},${y} H-16`),
    ...right.map(y => `M16,${y} H21`),
    ...(shape === 'mux' ? ['M0,15 V21'] : []),
  ].join(' ');
  return (
    <>
      {shape === 'adder' ? (
        <rect x={-16} y={-20} width={32} height={40} fillOpacity={0.35} />
      ) : (
        <path d={TRAPEZOID} fillOpacity={0.35} />
      )}
      {shape === 'adder' && <path d={SIGMA} fill="none" />}
      <path d={pins} fill="none" />
    </>
  );
};

/**
 * One gate or shift icon as an inline `<svg>`. Its colours come from the element it sits in:
 * `color` for the outline and the CSS `fill` for the body tint
 */
export const GateIcon: React.FC<{ kind: GateIconKind; size: GateIconSize }> = ({ kind, size }) => {
  const { viewBox, width, height, strokeWidth } = gateIconGeometry(kind, size);
  return (
    <svg viewBox={viewBox.join(' ')} width={width} height={height} aria-hidden="true">
      <g
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeOpacity={GATE_ICON_STROKE_OPACITY}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {isGate(kind) ? (
          <GateDrawing kind={kind} />
        ) : isComposite(kind) ? (
          <CompositeDrawing kind={kind} />
        ) : (
          <ShiftDrawing kind={kind} />
        )}
      </g>
    </svg>
  );
};

/**
 * The icon at menu size as a component with no props, for a palette entry's `icon`
 * (`PaletteItem.icon`). The corner's 60% opacity belongs to the node body only; in the menu the
 * icon draws at full opacity (GATES.md, "The icons")
 */
export function gateMenuIcon(kind: GateIconKind): ComponentType {
  const GateMenuIcon: React.FC = () => <GateIcon kind={kind} size="menu" />;
  return GateMenuIcon;
}

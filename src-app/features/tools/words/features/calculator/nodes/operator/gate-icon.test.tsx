import { render } from '@testing-library/react';
import { BitOperation, BitOperations } from '@shared/domain/blocks';
import { GATE_ICON_STROKE_OPACITY, GateIcon, gateIconGeometry, gateIconKind } from './gate-icon';

const GATES = [
  BitOperations.BitwiseAnd,
  BitOperations.BitwiseOr,
  BitOperations.BitwiseXor,
  BitOperations.BitwiseNot,
  BitOperations.BitwiseNand,
  BitOperations.BitwiseNor,
  BitOperations.BitwiseXnor,
];
const SHIFTS = [
  BitOperations.ShiftLeft,
  BitOperations.ShiftRight,
  BitOperations.ShiftRightUnsigned,
  BitOperations.RotateLeft,
  BitOperations.RotateRight,
];
const COMPOSITES = [BitOperations.HalfAdder, BitOperations.FullAdder, BitOperations.Mux];
const WITH_ICON: BitOperation[] = [...GATES, ...SHIFTS, ...COMPOSITES];

function renderIcon(kind: (typeof GATES | typeof SHIFTS | typeof COMPOSITES)[number]) {
  const svg = render(<GateIcon kind={kind} size="corner" />).container.querySelector('svg');
  if (svg === null) throw new Error('no svg');
  return svg;
}

describe('gateIconKind', () => {
  it('gives the seven gates, the three shifts, the two rotates and the three composites an icon', () => {
    for (const operation of WITH_ICON) expect(gateIconKind(operation)).toBe(operation);
  });

  it('gives every other operation none', () => {
    const others = Object.values(BitOperations).filter(op => !WITH_ICON.includes(op));
    expect(others).toHaveLength(Object.values(BitOperations).length - 15);
    for (const operation of others) expect(gateIconKind(operation)).toBeNull();
  });
});

describe('gateIconGeometry', () => {
  // GATES.md, "Sizes": the corner scale 0.45 on a body 40 tall, a stroke of about 1.45 px
  it.each([
    [BitOperations.BitwiseAnd, 22.95],
    [BitOperations.BitwiseOr, 24.75],
    [BitOperations.BitwiseNot, 21.15],
  ])('draws %s at the spec corner size', (kind, width) => {
    const { width: w, height, strokeWidth } = gateIconGeometry(kind, 'corner');
    expect(w).toBe(width);
    expect(height).toBe(19.8);
    expect(strokeWidth * 0.45).toBeCloseTo(1.45, 1);
  });

  it('widens the gate by the XOR back curve and by the bubble', () => {
    const width = (kind: (typeof GATES)[number]) => gateIconGeometry(kind, 'corner').viewBox[2];
    expect(width(BitOperations.BitwiseXor)).toBe(width(BitOperations.BitwiseOr) + 6);
    expect(width(BitOperations.BitwiseNand)).toBe(width(BitOperations.BitwiseAnd) + 8);
    expect(width(BitOperations.BitwiseNor)).toBe(width(BitOperations.BitwiseOr) + 8);
    expect(width(BitOperations.BitwiseXnor)).toBe(width(BitOperations.BitwiseXor) + 8);
  });

  it('draws a gate about 16 px tall with a 1.26 px stroke in the sidebar', () => {
    const { height, strokeWidth } = gateIconGeometry(BitOperations.BitwiseAnd, 'menu');
    expect(height).toBe(15.84);
    expect(strokeWidth * 0.36).toBeCloseTo(1.26);
  });

  it.each(SHIFTS)('draws %s at 28 x 20 in the corner, 21 x 15 in the sidebar', kind => {
    expect(gateIconGeometry(kind, 'corner')).toMatchObject({ width: 28, height: 20 });
    expect(gateIconGeometry(kind, 'menu')).toMatchObject({ width: 21, height: 15 });
  });

  // The composites use the gates' scale table on one 44 x 44 base-unit square (GATES.md, "Sizes")
  it.each(COMPOSITES)('draws %s in a 44 x 44 square centred on the body', kind => {
    expect(gateIconGeometry(kind, 'corner')).toMatchObject({
      viewBox: [-22, -22, 44, 44],
      width: 19.8,
      height: 19.8,
    });
    expect(gateIconGeometry(kind, 'menu')).toMatchObject({ width: 15.84, height: 15.84 });
    // the same stroke a gate uses, so the icons in one list carry the same line weight
    expect(gateIconGeometry(kind, 'corner').strokeWidth).toBe(
      gateIconGeometry(BitOperations.BitwiseAnd, 'corner').strokeWidth
    );
    expect(gateIconGeometry(kind, 'menu').strokeWidth).toBe(
      gateIconGeometry(BitOperations.BitwiseAnd, 'menu').strokeWidth
    );
  });

  it('keeps every drawing inside its viewBox, centred on the body', () => {
    for (const kind of GATES) {
      const [x, y, w, h] = gateIconGeometry(kind, 'corner').viewBox;
      expect(x).toBe(-6);
      expect(y).toBe(-h / 2);
      expect(w).toBeGreaterThan(0);
    }
  });
});

describe('GateIcon', () => {
  // The export walker's rules (GATES.md, "Implementation form, and the export")
  it.each([...GATES, ...SHIFTS, ...COMPOSITES])('draws %s in the form the export copies', kind => {
    const svg = renderIcon(kind);
    const html = svg.outerHTML;
    expect(svg.getAttribute('viewBox')).toBe(gateIconGeometry(kind, 'corner').viewBox.join(' '));
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(html).not.toMatch(/class=|var\(|<text/);

    // The stroke settings on one child group, strokes in currentColor
    const group = svg.firstElementChild;
    expect(svg.children).toHaveLength(1);
    expect(group?.tagName).toBe('g');
    expect(group?.getAttribute('stroke')).toBe('currentColor');
    expect(group?.getAttribute('stroke-opacity')).toBe(String(GATE_ICON_STROKE_OPACITY));
    expect(html).not.toMatch(/ stroke="(?!currentColor)/);
  });

  it.each([...GATES, ...COMPOSITES])('tints the body of %s with the inherited fill', kind => {
    const shapes = [...renderIcon(kind).querySelectorAll('path, circle, rect')];
    const body = shapes.filter(s => !s.hasAttribute('fill'));
    expect(body).toHaveLength(1);
    expect(body[0].getAttribute('fill-opacity')).toBe('0.35');
  });

  // Rule 5 of "Implementation form": no `<text>`, so the adders' Σ and the MUX's shape are paths
  it.each(COMPOSITES)('draws %s from paths and rects only, with no lettering', kind => {
    const svg = renderIcon(kind);
    expect(svg.querySelectorAll('text, tspan')).toHaveLength(0);
    expect(svg.textContent).toBe('');
    const shapes = [...svg.querySelectorAll('path, rect')];
    expect(shapes.length).toBeGreaterThanOrEqual(2);
    // every coordinate stays inside the square viewBox, so the export's copy fits
    const [x, , w] = gateIconGeometry(kind, 'corner').viewBox;
    for (const shape of shapes) {
      const numbers =
        shape.tagName === 'rect'
          ? [
              Number(shape.getAttribute('x')),
              Number(shape.getAttribute('y')),
              Number(shape.getAttribute('x')) + Number(shape.getAttribute('width')),
              Number(shape.getAttribute('y')) + Number(shape.getAttribute('height')),
            ]
          : (shape.getAttribute('d')?.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
      for (const n of numbers) {
        expect(n).toBeGreaterThanOrEqual(x);
        expect(n).toBeLessThanOrEqual(x + w);
      }
    }
  });

  it('draws the pins at the node’s dot positions, and SEL as the MUX’s stub', () => {
    const pinCount = (kind: (typeof COMPOSITES)[number]) => {
      const paths = [...renderIcon(kind).querySelectorAll('path')];
      const d = paths[paths.length - 1]?.getAttribute('d') ?? '';
      return (d.match(/M/g) ?? []).length;
    };
    expect(pinCount(BitOperations.HalfAdder)).toBe(4); // A and B in, Sum and Carry out
    expect(pinCount(BitOperations.FullAdder)).toBe(5); // A, B and CIN in
    expect(pinCount(BitOperations.Mux)).toBe(4); // two data inputs, the output, and SEL below
    const pathsOf = (kind: (typeof COMPOSITES)[number]) =>
      [...renderIcon(kind).querySelectorAll('path')].map(p => p.getAttribute('d')).join(' ');
    expect(pathsOf(BitOperations.Mux)).toContain('M0,15 V21'); // SEL on the bottom edge
    expect(pathsOf(BitOperations.Mux)).toContain('M-16,-20 L16,-10 L16,10 L-16,20 Z');
    // the adders say Σ with a path, not with a letter
    for (const kind of [BitOperations.HalfAdder, BitOperations.FullAdder]) {
      expect(pathsOf(kind)).toContain('M5,-9 H-5 L0,0 L-5,9 H5');
    }
  });

  it('draws a bubble on the inverting gates only', () => {
    for (const kind of GATES) {
      const inverted = /not|nand|nor|xnor/.test(kind);
      expect(renderIcon(kind).querySelectorAll('circle')).toHaveLength(inverted ? 1 : 0);
    }
  });

  it.each([
    [BitOperations.ShiftLeft, ['currentColor', 'currentColor', 'none']],
    [BitOperations.ShiftRight, ['currentColor', 'currentColor', 'none']],
    [BitOperations.ShiftRightUnsigned, ['none', 'currentColor', 'none']],
    [BitOperations.RotateLeft, ['currentColor', 'none', 'currentColor']],
    [BitOperations.RotateRight, ['currentColor', 'none', 'currentColor']],
  ])('fills the cells of %s by what comes in', (kind, fills) => {
    const cells = [...renderIcon(kind).querySelectorAll('rect')];
    expect(cells.map(c => c.getAttribute('fill'))).toEqual(fills);
  });
});

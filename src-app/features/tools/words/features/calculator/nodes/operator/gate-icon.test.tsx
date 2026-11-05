import { render } from '@testing-library/react';
import { BitOperation, BitOperations } from '@shared/tools/words/domain/blocks';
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
const WITH_ICON: BitOperation[] = [...GATES, ...SHIFTS];

function renderIcon(kind: (typeof GATES | typeof SHIFTS)[number]) {
  const svg = render(<GateIcon kind={kind} size="corner" />).container.querySelector('svg');
  if (svg === null) throw new Error('no svg');
  return svg;
}

describe('gateIconKind', () => {
  it('gives the seven gates, the three shifts and the two rotates an icon', () => {
    for (const operation of WITH_ICON) expect(gateIconKind(operation)).toBe(operation);
  });

  it('gives every other operation none', () => {
    const others = Object.values(BitOperations).filter(op => !WITH_ICON.includes(op));
    expect(others).toHaveLength(Object.values(BitOperations).length - 12);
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

  it('draws a gate about 22 px tall with a 1.5 px stroke in a menu', () => {
    const { height, strokeWidth } = gateIconGeometry(BitOperations.BitwiseAnd, 'menu');
    expect(height).toBe(22);
    expect(strokeWidth * 0.5).toBe(1.5);
  });

  it.each(SHIFTS)('draws %s at 28 x 20 at every size', kind => {
    for (const size of ['corner', 'menu'] as const) {
      expect(gateIconGeometry(kind, size)).toMatchObject({ width: 28, height: 20 });
    }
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
  it.each([...GATES, ...SHIFTS])('draws %s in the form the export copies', kind => {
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

  it.each(GATES)('tints the body of %s with the inherited fill', kind => {
    const shapes = [...renderIcon(kind).querySelectorAll('path, circle')];
    const body = shapes.filter(s => !s.hasAttribute('fill'));
    expect(body).toHaveLength(1);
    expect(body[0].getAttribute('fill-opacity')).toBe('0.35');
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

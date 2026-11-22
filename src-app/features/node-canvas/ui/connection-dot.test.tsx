/**
 * A list's port glyph (task 131 fix 1): the port's own glyph, unchanged, with an outline of the same
 * shape around it, centred on the anchor. Every shadow of the outline has no offset and no blur,
 * so its centre is the glyph's, and the glyph's centre is the anchor's (the dot is placed at the
 * root's centre, the root at the anchor). A port that isn't a list (Words' every port) has no
 * outline.
 */
import { render } from '@testing-library/react';
import { i18n } from '@i18n';
import type { PortGlyph } from '../geometry/ports';
import { ConnectionDot, LIST_OUTLINE, listOutlineShadow } from './connection-dot';

void i18n;

const GLYPHS: (PortGlyph | undefined)[] = [
  undefined,
  'circle',
  'square',
  'hollowSquare',
  'framedSquare',
  'diamond',
];

function dotOf(props: { glyph?: PortGlyph; hollow?: boolean; stacked?: boolean }) {
  const { container } = render(
    <ConnectionDot
      id="p"
      type="receiver"
      nodeId="n"
      left={40}
      top={30}
      relX={0}
      dotRadius={6}
      onMouseDown={() => undefined}
      {...props}
    />
  );
  const root = container.querySelector('[data-point-id="p"]') as HTMLElement;
  return { root, dot: root.firstElementChild as HTMLElement };
}

/** A box-shadow's parts: "0 0 0 2px red, …" → offsets, blur and spread of each */
function shadows(value: string) {
  return value
    .split(/,(?![^(]*\))/)
    .map(s => s.trim().split(/\s+/))
    .map(([x, y, blur, spread]) => ({
      x: parseFloat(x),
      y: parseFloat(y),
      blur: parseFloat(blur),
      spread: parseFloat(spread),
    }));
}

describe('the list glyph', () => {
  it('is the glyph with its outline around it, centred: no offset, whole pixels', () => {
    for (const glyph of GLYPHS) {
      for (const hollow of [false, true]) {
        const { root, dot } = dotOf({ glyph, hollow, stacked: true });
        // The anchor: the root at (left, top), the dot at the root's centre
        expect(root.style.left).toBe('40px');
        expect(root.style.top).toBe('30px');
        const parts = shadows(dot.style.boxShadow);
        expect(parts).toHaveLength(2);
        for (const p of parts) {
          expect(p).toMatchObject({ x: 0, y: 0, blur: 0 });
          expect(Number.isInteger(p.spread)).toBe(true);
        }
        expect(parts.map(p => p.spread)).toEqual([
          LIST_OUTLINE.gap,
          LIST_OUTLINE.gap + LIST_OUTLINE.width,
        ]);
      }
    }
  });

  it('keeps the port’s own glyph and its size: the outline takes no room', () => {
    for (const glyph of GLYPHS) {
      const plain = dotOf({ glyph });
      const list = dotOf({ glyph, stacked: true });
      expect(list.dot.className).toBe(plain.dot.className);
      expect(list.dot.style.width).toBe(plain.dot.style.width);
      expect(list.dot.style.height).toBe(plain.dot.style.height);
      expect(list.root.style.width).toBe(plain.root.style.width);
      expect(list.dot.style.backgroundColor).toBe(plain.dot.style.backgroundColor);
    }
  });

  it('isn’t drawn on a port that isn’t a list (Words’ ports)', () => {
    for (const glyph of GLYPHS) {
      expect(dotOf({ glyph }).dot.style.boxShadow).toBe('');
    }
  });

  it('is the glyph’s colour, with the node’s ground between', () => {
    expect(listOutlineShadow('rgb(1, 2, 3)')).toBe(
      '0 0 0 1px var(--node-background-color), 0 0 0 2px rgb(1, 2, 3)'
    );
  });
});

/**
 * A list's port glyph: the port's own glyph, unchanged, with an outline of the same
 * shape around it, centred on the anchor. Every shadow of the outline has no offset and no blur,
 * so its centre is the glyph's, and the glyph's centre is the anchor's (the dot is placed at the
 * root's centre, the root at the anchor). A port that isn't a list (Words' every port) has no
 * outline.
 */
import { render } from '@testing-library/react';
import { i18n } from '@i18n';
import type { PortGlyph } from '@shared/domain/ports';
import {
  ConnectionDot,
  type ConnectionDotProps,
  FREE_STRENGTH,
  LIST_OUTLINE,
  listOutlineShadow,
  mixWithGround,
} from './connection-dot';
import { anchorText } from '@ui/controls/hint-tooltip/hint-test-utils';

void i18n;

const GLYPHS: (PortGlyph | undefined)[] = [
  undefined,
  'circle',
  'square',
  'hollowSquare',
  'framedSquare',
  'diamond',
];

function dotOf(props: Partial<ConnectionDotProps>) {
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
      for (const wired of [false, true]) {
        const { root, dot } = dotOf({ glyph, wired, ground: '#1e293b', stacked: true });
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

describe('a free port', () => {
  const GROUND = '#1e293b';

  it('is its colour mixed with the node’s ground: opaque, never opacity', () => {
    for (const glyph of GLYPHS) {
      const free = dotOf({ glyph, wired: false, ground: GROUND, stacked: true }).dot;
      const wired = dotOf({ glyph, wired: true, ground: GROUND, stacked: true }).dot;
      expect(free.style.opacity).toBe('');
      expect(wired.style.opacity).toBe('');
      expect(free.dataset.portColor).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
      expect(free.dataset.portColor).not.toBe(wired.dataset.portColor);
      // The list outline fades with it: drawn in the same mixed colour
      expect(free.style.boxShadow).toContain(free.dataset.portColor);
      // The same shape, free or wired
      expect(free.className).toBe(wired.className);
      expect(free.dataset.portGlyph).toBe(wired.dataset.portGlyph);
    }
  });

  it('keeps the node’s ground inside text’s and a record’s ring', () => {
    for (const glyph of ['hollowSquare', 'framedSquare'] as const) {
      const free = dotOf({ glyph, wired: false, ground: GROUND }).dot;
      expect(free.style.background || free.style.backgroundColor).toContain(
        'var(--node-background-color)'
      );
      expect(free.style.borderColor).toBe(free.dataset.portColor);
    }
  });

  it('has a record’s square inside its ring, faded with it', () => {
    const { dot } = dotOf({ glyph: 'framedSquare', wired: false, ground: GROUND });
    const square = dot.firstElementChild as HTMLElement;
    expect(square.style.backgroundColor).toBe(dot.dataset.portColor);
    expect(parseFloat(square.style.borderWidth)).toBeCloseTo(2.4);
    expect(dotOf({ glyph: 'hollowSquare' }).dot.childElementCount).toBe(0);
  });

  it('mixes by FREE_STRENGTH, in JS for plain colours, else by CSS color-mix', () => {
    expect(FREE_STRENGTH).toBeGreaterThanOrEqual(0.5);
    expect(FREE_STRENGTH).toBeLessThanOrEqual(0.6);
    expect(mixWithGround('#ffffff', '#000000', 0.5)).toBe('rgb(128, 128, 128)');
    expect(mixWithGround('#E977C3', '#1e293b', 0.55)).toBe('rgb(142, 84, 134)');
    expect(mixWithGround('rgb(10, 20, 30)', '#000', 1)).toBe('rgb(10, 20, 30)');
    expect(mixWithGround('var(--x)', '#000', 0.55)).toBe('color-mix(in srgb, var(--x) 55%, #000)');
    expect(mixWithGround('#fff', undefined, 0.55)).toBe(
      'color-mix(in srgb, #fff 55%, var(--node-background-color))'
    );
  });

  it('is full strength when a tool doesn’t say', () => {
    const { dot } = dotOf({ glyph: 'square' });
    expect(dot.dataset.portWired).toBe('');
  });
});

describe('a port’s hover', () => {
  const divisor = { key: 'tools.words.nodes.operationPort.divisor' } as const;

  it('is the tool’s words when the pointer arrives, the description until then', () => {
    const { root } = dotOf({
      hover: (_id, stateOnly) => (stateOnly ? undefined : 'A number in.'),
      description: divisor,
    });
    expect(root).toHaveAttribute('aria-label', 'Divisor');
    expect(anchorText(root)).toBe('A number in.');
    expect(anchorText(root, false)).toBeUndefined();
  });
});

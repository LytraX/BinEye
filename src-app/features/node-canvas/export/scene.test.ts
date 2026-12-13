import { fontFaceRule } from './fonts';
import { fitPngScale, MAX_PNG_PIXELS, MAX_PNG_SIDE } from './rasterize';
import {
  anchorX,
  checkerboardImage,
  EXPORT_MARGIN,
  linearGradientImage,
  isInsetRing,
  parseBoxShadows,
  sceneBounds,
  snapRect,
  textAnchor,
  toPaint,
} from './scene';

describe('toPaint', () => {
  it('splits rgba() into a colour and an opacity', () => {
    expect(toPaint('rgba(255, 255, 255, 0.1)')).toEqual({ color: '#ffffff', opacity: 0.1 });
    expect(toPaint('rgb(30, 41, 59)')).toEqual({ color: '#1e293b', opacity: 1 });
    expect(toPaint('rgb(1 2 3 / 50%)')).toEqual({ color: '#010203', opacity: 0.5 });
  });

  it('reads hex colours', () => {
    expect(toPaint('#abc')).toEqual({ color: '#aabbcc', opacity: 1 });
    expect(toPaint('#11223380')).toEqual({ color: '#112233', opacity: 128 / 255 });
  });

  it('has no paint for transparent and unknown colours', () => {
    expect(toPaint('rgba(0, 0, 0, 0)')).toBeNull();
    expect(toPaint('transparent')).toBeNull();
    expect(toPaint('none')).toBeNull();
    expect(toPaint('currentcolor')).toBeNull();
    expect(toPaint('')).toBeNull();
  });
});

describe('text anchoring', () => {
  it('anchors as the block aligns', () => {
    expect(textAnchor('center')).toBe('middle');
    expect(textAnchor('-webkit-center')).toBe('middle');
    expect(textAnchor('right')).toBe('end');
    expect(textAnchor('end')).toBe('end');
    expect(textAnchor('left')).toBe('start');
    expect(textAnchor('start')).toBe('start');
    expect(textAnchor('justify')).toBe('start');
  });

  it('puts the anchor at the run start, centre or end', () => {
    const rect = { x: 10, y: 0, width: 40, height: 12 };
    expect(anchorX(rect, 'start')).toBe(10);
    expect(anchorX(rect, 'middle')).toBe(30);
    expect(anchorX(rect, 'end')).toBe(50);
  });
});

describe('sceneBounds', () => {
  it('is the union of the node rects plus the margin', () => {
    expect(
      sceneBounds([
        { x: 0, y: 10, width: 100, height: 50 },
        { x: -20, y: 100, width: 30, height: 30 },
      ])
    ).toEqual({
      x: -20 - EXPORT_MARGIN,
      y: 10 - EXPORT_MARGIN,
      width: 120 + 2 * EXPORT_MARGIN,
      height: 120 + 2 * EXPORT_MARGIN,
    });
  });

  it('has no bounds without nodes', () => {
    expect(sceneBounds([])).toBeNull();
  });
});

describe('linearGradientImage', () => {
  const rect = { x: 10, y: 20, width: 100, height: 20 };

  it('reads a side direction as a line across the box, stops at the ends', () => {
    expect(
      linearGradientImage('linear-gradient(to right, rgb(0, 0, 0), rgb(255, 0, 0))', rect)
    ).toEqual({
      type: 'linear-gradient',
      x1: 10,
      y1: 30,
      x2: 110,
      y2: 30,
      stops: [
        { offset: 0, color: '#000000', opacity: 1 },
        { offset: 1, color: '#ff0000', opacity: 1 },
      ],
    });
  });

  it('keeps a transparent stop as a colour at opacity 0 (the alpha slider)', () => {
    const image = linearGradientImage(
      'linear-gradient(to right, rgba(120, 86, 52, 0), rgb(120, 86, 52))',
      rect
    );
    expect(image?.stops[0]).toEqual({ offset: 0, color: '#785634', opacity: 0 });
  });

  it('defaults to top to bottom and reads angles', () => {
    const line = (css: string) => {
      const image = linearGradientImage(css, rect);
      return image && [image.x1, image.y1, image.x2, image.y2].map(v => +v.toFixed(6));
    };
    expect(line('linear-gradient(#000, #fff)')).toEqual([60, 20, 60, 40]);
    expect(line('linear-gradient(180deg, #000, #fff)')).toEqual([60, 20, 60, 40]);
    expect(line('linear-gradient(to top, #000, #fff)')).toEqual([60, 40, 60, 20]);
    const quarter = linearGradientImage('linear-gradient(0.25turn, #000, #fff)', rect);
    expect(quarter && [quarter.x1, quarter.x2].map(v => +v.toFixed(6))).toEqual([10, 110]);
  });

  it('spreads stops without a position and reads % and px positions', () => {
    const image = linearGradientImage(
      'linear-gradient(to right, #000, #111, #222 50%, #333 75px, #444)',
      rect
    );
    expect(image?.stops.map(s => s.offset)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    // A position below an earlier one is raised to it
    const raised = linearGradientImage('linear-gradient(to right, #000 60%, #fff 20%)', rect);
    expect(raised?.stops.map(s => s.offset)).toEqual([0.6, 0.6]);
  });

  it('makes a corner direction perpendicular to the other diagonal', () => {
    const image = linearGradientImage('linear-gradient(to top right, #000, #fff)', rect);
    // The line's direction is (height, -width), normalised
    const dx = (image?.x2 ?? 0) - (image?.x1 ?? 0);
    const dy = (image?.y2 ?? 0) - (image?.y1 ?? 0);
    expect(dx * 100 + dy * 20).toBeCloseTo(0, 6);
    expect(dx).toBeGreaterThan(0);
    expect(dy).toBeLessThan(0);
  });

  it('has no image for what it can not read', () => {
    expect(linearGradientImage('radial-gradient(#000, #fff)', rect)).toBeNull();
    expect(linearGradientImage('linear-gradient(to right, #000)', rect)).toBeNull();
    expect(linearGradientImage('linear-gradient(to right, #000 1em, #fff)', rect)).toBeNull();
    // Computed styles hold rgb(); named colours (other than transparent) are not read
    expect(linearGradientImage('linear-gradient(red, blue)', rect)).toBeNull();
  });
});

describe('parseBoxShadows', () => {
  it('reads the computed form, several shadows and inset', () => {
    expect(parseBoxShadows('rgba(0, 0, 0, 0.5) 0px 4px 6px -1px')).toEqual([
      {
        paint: { color: '#000000', opacity: 0.5 },
        offsetX: 0,
        offsetY: 4,
        blur: 6,
        spread: -1,
        inset: false,
      },
    ]);
    const two = parseBoxShadows(
      'rgb(255, 0, 0) 1px 2px 0px 0px, rgb(0, 0, 255) 0px 0px 3px 0px inset'
    );
    expect(two.map(s => [s.paint?.color, s.offsetX, s.blur, s.inset])).toEqual([
      ['#ff0000', 1, 0, false],
      ['#0000ff', 0, 3, true],
    ]);
    expect(parseBoxShadows('none')).toEqual([]);
  });
});

describe('isInsetRing', () => {
  it('is an inset shadow with only a spread', () => {
    const ring = (css: string) => parseBoxShadows(css).map(isInsetRing);
    expect(ring('rgb(1, 2, 3) 0px 0px 0px 1px inset, rgba(0, 0, 0, 0.4) 0px 1px 3px 0px')).toEqual([
      true,
      false,
    ]);
    expect(ring('rgb(1, 2, 3) 0px 0px 0px 1px')).toEqual([false]);
    expect(ring('rgb(1, 2, 3) 0px 1px 0px 1px inset')).toEqual([false]);
    expect(ring('rgb(1, 2, 3) 0px 0px 2px 1px inset')).toEqual([false]);
  });
});

describe('checkerboardImage', () => {
  it('reads the alpha-pattern mixin: the background colour in the top-left quarter', () => {
    expect(
      checkerboardImage(
        'repeating-conic-gradient(rgb(255, 255, 255) 0%, rgb(255, 255, 255) 25%, rgb(221, 221, 221) 25%, rgb(221, 221, 221) 50%)',
        '8px 8px'
      )
    ).toEqual({ type: 'checkerboard', size: 8, colors: ['#dddddd', '#ffffff'] });
    expect(checkerboardImage('none', 'auto')).toEqual({
      type: 'checkerboard',
      size: 8,
      colors: ['#dddddd', '#ffffff'],
    });
  });
});

describe('snapRect', () => {
  it('puts the edges on whole px after the 1/64 px layout quantisation', () => {
    // A header measured as 24.49995 px is 24.5 in layout units: its half pixel rounds down
    expect(snapRect({ x: 1912, y: 1476, width: 202, height: 24.49995 })).toEqual({
      x: 1912,
      y: 1476,
      width: 202,
      height: 24,
    });
    expect(snapRect({ x: 0.4, y: 10.51, width: 10.2, height: 1.2 })).toEqual({
      x: 0,
      y: 11,
      width: 11,
      height: 1,
    });
  });
});

describe('fitPngScale', () => {
  it('keeps a scale that fits', () => {
    expect(fitPngScale(2415, 1678, 2)).toBe(2);
    expect(fitPngScale(2415, 1678, 4)).toBe(4);
  });

  it('reduces a scale over the side limit to the largest that fits', () => {
    // 9522 px wide: 4× and 2× are over 16384 px
    expect(fitPngScale(9522, 1678, 4)).toBe(1.72);
    expect(fitPngScale(9522, 1678, 2)).toBe(1.72);
    expect(Math.round(9522 * 1.72)).toBeLessThanOrEqual(MAX_PNG_SIDE);
  });

  it('reduces a scale over the area limit', () => {
    const scale = fitPngScale(12000, 9000, 1);
    expect(scale).toBe(0.96);
    expect(Math.round(12000 * scale) * Math.round(9000 * scale)).toBeLessThanOrEqual(
      MAX_PNG_PIXELS
    );
  });

  it('rounds down to 2 decimals, never past the limits', () => {
    for (const [w, h] of [
      [16385, 10],
      [5000, 5000],
      [8191.5, 333.33],
    ]) {
      const scale = fitPngScale(w, h, 4);
      expect(Math.round(scale * 100)).toBe(scale * 100);
      expect(Math.round(w * scale)).toBeLessThanOrEqual(MAX_PNG_SIDE);
      expect(Math.round(h * scale)).toBeLessThanOrEqual(MAX_PNG_SIDE);
      expect(Math.round(w * scale) * Math.round(h * scale)).toBeLessThanOrEqual(MAX_PNG_PIXELS);
    }
  });
});

describe('fontFaceRule', () => {
  it('writes a woff2 data URL rule', () => {
    expect(fontFaceRule({ family: 'Inter', weight: '400', style: 'normal' }, 'AAAA')).toBe(
      "@font-face{font-family:'Inter';font-style:normal;font-weight:400;" +
        "src:url(data:font/woff2;base64,AAAA) format('woff2');}"
    );
  });
});

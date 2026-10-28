import { fontFaceRule } from './fonts';
import { fitPngScale, MAX_PNG_PIXELS, MAX_PNG_SIDE } from './rasterize';
import { anchorX, EXPORT_MARGIN, sceneBounds, textAnchor, toPaint } from './scene';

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

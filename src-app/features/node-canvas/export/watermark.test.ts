/**
 * The BinEye watermark of the sheets' exports: present by default and absent only with the
 * internal parameter, its size (the clamps), its place in the grown band, the dark/light choice.
 */
import { num, renderSvg } from './render-svg';
import type { ExportScene } from './scene';
import { EXPORT_MARGIN } from './scene';
import { exportBounds, watermarkMarkup, watermarkPlacement, watermarkVariant } from './watermark';
import { WATERMARK_LOGO } from './watermark-logo';

/** A scene with one node, `width` px wide, on `background` */
function scene(width: number, background = '#2e333d', height = 620): ExportScene {
  return {
    bounds: { x: -EXPORT_MARGIN, y: -EXPORT_MARGIN, width, height },
    background: { color: background, opacity: 1 },
    lines: [],
    nodes: [
      {
        id: 'n',
        rect: { x: 0, y: 0, width: width - 2 * EXPORT_MARGIN, height: height - 2 * EXPORT_MARGIN },
        primitives: [],
      },
    ],
  };
}

describe('watermark: present by default', () => {
  it('is drawn by default and absent only with the internal parameter', () => {
    const on = renderSvg(scene(1200), { fonts: '' });
    expect(on).toContain('data-export="watermark"');
    expect(on).toContain('opacity="0.2"');
    expect(renderSvg(scene(1200), { fonts: '', watermark: true })).toBe(on);
    expect(renderSvg(scene(1200), { fonts: '', watermark: false })).not.toContain(
      'data-export="watermark"'
    );
  });

  it('draws the name, the line and the mark of the logo', () => {
    const svg = renderSvg(scene(1200), { fonts: '' });
    expect(svg).toContain(`d="${WATERMARK_LOGO.name}"`);
    expect(svg).toContain(`d="${WATERMARK_LOGO.line}"`);
    expect(svg).toContain('url(#bwg1)');
    expect(svg).toContain('id="bwg1"');
    expect(svg).toContain('id="bwg2"');
    expect(svg).toContain('id="bwg3"');
  });

  it('is deterministic', () => {
    expect(watermarkMarkup(watermarkPlacement(scene(1200)))).toBe(
      watermarkMarkup(watermarkPlacement(scene(1200)))
    );
  });

  it('leaves the ids a scene draws alone (g…, c…-…)', () => {
    const svg = renderSvg(scene(1200), { fonts: '' });
    const ids = [...svg.matchAll(/\sid="([^"]*)"/g)].map(m => m[1]);
    expect(ids.sort()).toEqual(['bwg1', 'bwg2', 'bwg3']);
  });
});

describe('watermark: size and the clamps', () => {
  it('is 12 % of a normal export, below the line threshold on a small one', () => {
    const small = watermarkPlacement(scene(400)); // 12 % would be 48 px
    expect(small.width).toBe(64);
    expect(small.withLine).toBe(false); // its line would be under 4 px tall

    const normal = watermarkPlacement(scene(1200));
    expect(normal.width).toBeCloseTo(144, 6);
    expect(normal.withLine).toBe(true);

    const huge = watermarkPlacement(scene(10000)); // 12 % would be 1200 px
    expect(huge.width).toBe(240);
    expect(huge.withLine).toBe(true);
  });

  it('drops the line under its minimum size and keeps it above', () => {
    expect(watermarkPlacement(scene(1000)).width).toBeCloseTo(120, 6); // < 125
    expect(watermarkPlacement(scene(1000)).withLine).toBe(false);
    expect(watermarkPlacement(scene(1100)).width).toBeCloseTo(132, 6);
    expect(watermarkPlacement(scene(1100)).withLine).toBe(true);
  });

  it('keeps the logo aspect', () => {
    const p = watermarkPlacement(scene(1200));
    expect(p.height / p.width).toBeCloseTo(WATERMARK_LOGO.height / WATERMARK_LOGO.width, 9);
  });
});

describe('watermark: place in the grown band', () => {
  it('sits below the scene, on the content’s left margin, never inside the bounds', () => {
    const s = scene(1200);
    const p = watermarkPlacement(s);
    expect(p.x).toBe(s.bounds.x + EXPORT_MARGIN);
    expect(p.y).toBe(s.bounds.y + s.bounds.height);
    const grown = exportBounds(s);
    expect(grown.height).toBeCloseTo(s.bounds.height + p.height + EXPORT_MARGIN, 6);
    // the whole logo fits the grown canvas with a margin below it
    expect(p.y + p.height).toBeLessThanOrEqual(grown.y + grown.height);
    expect(p.x + p.width).toBeLessThan(grown.x + grown.width);
  });

  it('grows the export canvas and paints its background to the grown size', () => {
    const s = scene(1200);
    const svg = renderSvg(s, { fonts: '' });
    const grown = exportBounds(s);
    const h = num(grown.height);
    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" width="${grown.width}"`)).toBe(
      true
    );
    expect(svg).toContain(`<rect x="-60" y="-60" width="1200" height="${h}" fill="#2e333d"/>`);
    // without it the canvas is the scene's bounds (the goldens)
    expect(exportBounds(s, false)).toBe(s.bounds);
    expect(renderSvg(s, { fonts: '', watermark: false })).toContain(
      `<rect x="-60" y="-60" width="1200" height="${num(s.bounds.height)}" fill="#2e333d"/>`
    );
  });

  it('is the last thing drawn, over the background', () => {
    const svg = renderSvg(scene(1200), { fonts: '' });
    expect(svg.indexOf('data-export="watermark"')).toBeGreaterThan(svg.indexOf('<rect'));
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
  });
});

describe('watermark: dark and light', () => {
  it('chooses by the background’s luminance', () => {
    // the app's two: the dark sheet's #2e333d and the light sheet's #fff
    expect(watermarkVariant(scene(1200, '#2e333d'))).toBe('dark');
    expect(watermarkVariant(scene(1200, '#ffffff'))).toBe('light');
    expect(watermarkVariant(scene(1200, '#000000'))).toBe('dark');
    expect(watermarkVariant(scene(1200, '#808080'))).toBe('dark');
    expect(watermarkVariant(scene(1200, '#c0c0c0'))).toBe('light');
  });

  it('paints the white name on dark and the ink name on light backgrounds', () => {
    expect(watermarkMarkup(watermarkPlacement(scene(1200, '#2e333d')))).toContain(
      `fill="${WATERMARK_LOGO.variants.dark.name}"`
    );
    expect(watermarkMarkup(watermarkPlacement(scene(1200, '#ffffff')))).toContain(
      `fill="${WATERMARK_LOGO.variants.light.name}"`
    );
    expect(watermarkMarkup(watermarkPlacement(scene(1200, '#ffffff')))).toContain(
      `fill="${WATERMARK_LOGO.variants.light.line}"`
    );
  });
});

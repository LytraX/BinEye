/**
 * The reduced-scale message decision (`pngScaleReduced`), and the scale it names
 */
import { fitPngScale, reducedPngScale } from './rasterize';

describe('reducedPngScale', () => {
  it('names the scale used when it is below the one chosen', () => {
    expect(reducedPngScale(1.72, 4)).toBe(1.72);
  });

  it('says nothing for a PNG at the chosen scale', () => {
    expect(reducedPngScale(2, 2)).toBeNull();
    expect(reducedPngScale(4, 4)).toBeNull();
  });

  it('says nothing for an SVG (no scale)', () => {
    expect(reducedPngScale(null, 2)).toBeNull();
  });

  it('with fitPngScale: a sheet too large for 4× (task 25: 9522 px wide)', () => {
    const used = fitPngScale(9522, 1678, 4);
    expect(reducedPngScale(used, 4)).toBe(1.72);
    expect(reducedPngScale(fitPngScale(9522, 1678, 1), 1)).toBeNull();
  });
});

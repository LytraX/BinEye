/**
 * The reduced-scale message decision (`pngScaleReduced`) and the scale it names, and what is
 * painted on the PNG's canvas
 */
import { fitPngScale, rasterizeSvg, reducedPngScale } from './rasterize';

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

  it('with fitPngScale: a sheet too large for 4× (9522 px wide)', () => {
    const used = fitPngScale(9522, 1678, 4);
    expect(reducedPngScale(used, 4)).toBe(1.72);
    expect(reducedPngScale(fitPngScale(9522, 1678, 1), 1)).toBeNull();
  });
});

describe('rasterizeSvg', () => {
  const NativeImage = window.Image;

  afterEach(() => {
    window.Image = NativeImage;
    jest.restoreAllMocks();
  });

  it('paints the background over the whole px canvas, then the picture', async () => {
    window.Image = class {
      onload?: () => void;
      set src(_: string) {
        queueMicrotask(() => this.onload?.());
      }
    } as unknown as typeof Image;
    const calls: unknown[][] = [];
    const ctx = {
      fillStyle: '',
      fillRect: (...box: number[]) => calls.push(['fill', ctx.fillStyle, ...box]),
      drawImage: (_: unknown, ...box: number[]) => calls.push(['picture', ...box]),
    };
    jest
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx as unknown as RenderingContext);
    jest
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation(done => done(new Blob(['png'])));

    const { scale } = await rasterizeSvg('<svg/>', 3160, 3738.93, 4, 'rgb(46, 51, 61)');

    expect(scale).toBe(2.9);
    expect(calls).toEqual([
      ['fill', 'rgb(46, 51, 61)', 0, 0, 9164, 10843],
      ['picture', 0, 0, 9164, 10843],
    ]);
  });
});

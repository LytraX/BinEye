/** Pictures as data URLs: the pixels a bitmap has, and the ones an SVG needs where it's drawn */
import { isSvgPicture, pictureUrl, svgPictureUrl } from './picture-url';

const drawImage = jest.fn();
const picture = (src: string) => Object.assign(new Image(), { src });
const SVG = 'data:image/svg+xml;base64,PHN2Zy8+';

beforeEach(() => {
  drawImage.mockReset();
  const { prototype } = HTMLCanvasElement;
  jest.spyOn(prototype, 'getContext').mockReturnValue({ drawImage } as never);
  jest.spyOn(prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement, type) {
    return `${type} ${this.width}x${this.height}`;
  });
});
afterEach(() => jest.restoreAllMocks());

it('gives a bitmap at the size asked for, as a PNG or a JPEG', () => {
  const bitmap = document.createElement('canvas');
  expect(pictureUrl(bitmap, { width: 40, height: 30 })).toBe('image/png 40x30');
  expect(pictureUrl(bitmap, { width: 40, height: 30 }, 'image/jpeg')).toBe('image/jpeg 40x30');
});

it('gives nothing for one the browser keeps', () => {
  jest.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => {
    throw new DOMException('Tainted canvases may not be exported.', 'SecurityError');
  });
  expect(pictureUrl(document.createElement('canvas'), { width: 4, height: 3 })).toBeNull();
});

it('gives an SVG four times the size it is drawn at, up to 4096 px', () => {
  expect(svgPictureUrl(picture(SVG), { width: 288, height: 144 })).toBe('image/png 1152x576');
  expect(svgPictureUrl(picture(SVG), { width: 2048, height: 1024 })).toBe('image/png 4096x2048');
});

it('gives the part of an SVG that is asked for', () => {
  const part = { x: 100, y: 50, width: 200, height: 100 };
  const icon = picture(SVG);
  expect(svgPictureUrl(icon, { width: 5000, height: 5000 }, part)).toBe('image/png 800x400');
  expect(drawImage).toHaveBeenCalledWith(icon, -400, -200, 20000, 20000);
});

it('draws an SVG that may have no size of its own from one of its natural size', () => {
  const bare = picture(SVG);
  Object.defineProperty(bare, 'naturalWidth', { value: 300 });
  Object.defineProperty(bare, 'naturalHeight', { value: 150 });
  expect(svgPictureUrl(bare, { width: 600, height: 300 })).toBe('image/png 2400x1200');
  // At its own size first, where the browser's size for it is the canvas's
  expect(drawImage).toHaveBeenNthCalledWith(1, bare, 0, 0);
  const [source, ...place] = drawImage.mock.calls[1];
  expect(source).toBeInstanceOf(HTMLCanvasElement);
  expect([source.width, source.height]).toEqual([300, 150]);
  expect(place).toEqual([-0, -0, 2400, 1200]);
});

it('knows an SVG by its source', () => {
  expect(isSvgPicture(picture(SVG))).toBe(true);
  expect(isSvgPicture(picture('data:image/png;base64,AA=='))).toBe(false);
  expect(isSvgPicture(document.createElement('canvas'))).toBe(false);
});

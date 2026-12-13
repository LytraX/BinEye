/** An SVG is decoded from a `data:` URL: the canvas it's drawn on can then be read, always */
import { blobToBase64 } from '@utils/filesystem';
import { decodeImage } from './use-image-data';

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 20"><foreignObject>κλειδί</foreignObject></svg>';

const decode = jest.fn(() => Promise.resolve());
beforeEach(() => {
  decode.mockClear();
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: decode,
  });
});

it('decodes an SVG from its own bytes, at the size its text gives', async () => {
  const blob = new Blob([SVG], { type: 'image/svg+xml' });
  const { picture, dims } = await decodeImage('svg', blob, { width: 32, height: 20 });
  expect((picture as HTMLImageElement).src).toBe(
    `data:image/svg+xml;base64,${await blobToBase64(blob)}`
  );
  expect(decode).toHaveBeenCalledTimes(1);
  expect(dims).toEqual({ width: 32, height: 20 });
});

it('holds an SVG without a size in one that has the size shown', async () => {
  const blob = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><circle r="9"/></svg>']);
  const { picture, dims } = await decodeImage('svg', blob);
  expect(dims).toEqual({ width: 300, height: 150 });
  const { src } = picture as HTMLImageElement;
  const held = new DOMParser().parseFromString(atob(src.split(',')[1]), 'image/svg+xml');
  expect(held.documentElement.getAttribute('width')).toBe('300');
  expect(held.documentElement.getAttribute('height')).toBe('150');
  expect(held.querySelector('image')?.getAttribute('href')).toBe(
    `data:image/svg+xml;base64,${await blobToBase64(blob)}`
  );
});

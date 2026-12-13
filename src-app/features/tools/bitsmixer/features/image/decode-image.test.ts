/** An SVG is decoded from a `data:` URL: the canvas it's drawn on can then be read, always */
import { blobToBase64 } from '@utils/filesystem';
import { decodeImage } from './use-image-data';

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 20"><foreignObject>κλειδί</foreignObject></svg>';

it('decodes an SVG from its own bytes, at the size its text gives', async () => {
  const decode = jest.fn(() => Promise.resolve());
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value: decode,
  });
  const blob = new Blob([SVG], { type: 'image/svg+xml' });
  const { picture, dims } = await decodeImage('svg', blob, { width: 32, height: 20 });
  expect((picture as HTMLImageElement).src).toBe(
    `data:image/svg+xml;base64,${await blobToBase64(blob)}`
  );
  expect(decode).toHaveBeenCalledTimes(1);
  expect(dims).toEqual({ width: 32, height: 20 });
});

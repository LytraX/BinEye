/** The page's reading of an image's trailer, on the values scripts/bitsmixer/image-oracle.py makes */
import fs from 'node:fs';
import path from 'node:path';
import { hexToBytes } from '@shared/utils/hex';
import { IMAGE_TRAILER, PIXEL_FORMATS, readImageTrailer, tileOffset } from './image-value';

interface MadeCase {
  name: string;
  out?: { image?: { hex?: string } };
}
const { cases } = JSON.parse(
  fs.readFileSync(path.resolve('src-shared/ops/image/make/vectors/make.json'), 'utf8')
) as { cases: MadeCase[] };
const values = cases.flatMap(c => (c.out?.image?.hex ? [hexToBytes(c.out.image.hex)] : []));
const trailer = (value: Uint8Array) => value.slice(-IMAGE_TRAILER);

it('reads the trailer of every image the oracle makes', () => {
  expect(values.length).toBeGreaterThan(20);
  const formats = new Set<string>();
  for (const value of values) {
    const info = readImageTrailer(trailer(value));
    if (!info) throw new Error('not read');
    formats.add(info.format);
    // The rows are in the value, before the trailer, but for the last row's padding
    const rows = (info.height - 1) * info.rowBytes;
    expect(value.length - IMAGE_TRAILER).toBeGreaterThan(rows);
    expect(value.length - IMAGE_TRAILER).toBeLessThanOrEqual(rows + info.rowBytes);
  }
  // Index 8 and RGBA 16 come from no raw bytes
  expect(formats.size).toBe(PIXEL_FORMATS.length - 2);
});

it('refuses what this BinEye doesn’t know', () => {
  const good = trailer(values[0]);
  const changed = (at: number, value: number) => {
    const t = good.slice();
    t[at] = value;
    return readImageTrailer(t);
  };
  expect(readImageTrailer(good)).not.toBeNull();
  expect(changed(0, 0)).toBeNull();
  expect(changed(4, 2)).toBeNull();
  expect(changed(6, 0)).toBeNull();
  expect(changed(6, 13)).toBeNull();
  expect(changed(7, 4)).toMatchObject({ clear: true });
  expect(changed(7, 8)).toBeNull();
  expect(readImageTrailer(good.slice(1))).toBeNull();
});

it('finds a tile by its column and row', () => {
  const image = { width: 600, height: 300 };
  expect(tileOffset(image, 0, 0)).toBe(0);
  expect(tileOffset(image, 2, 0)).toBe(2 * 256 * 256 * 4);
  expect(tileOffset(image, 1, 1)).toBe(4 * 256 * 256 * 4);
});

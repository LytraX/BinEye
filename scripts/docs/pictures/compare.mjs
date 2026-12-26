// Two pictures by their pixels, and a picture of how they differ

import sharp from 'sharp';

/**
 * A picture as the repository keeps it: with 256 colours, a third of the size it has with all of
 * them. Without dithering, which puts dots into the app's plain areas
 */
export const encode = image =>
  sharp(image)
    .removeAlpha()
    .png({ palette: true, dither: 0, effort: 10, compressionLevel: 9 })
    .toBuffer();

async function pixels(image, size) {
  const { data, info } = await sharp(image)
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = size ?? info;
  if (width === info.width && height === info.height) return { data, width, height };
  const larger = Buffer.alloc(width * height * 3);
  for (let y = 0; y < info.height; y++) {
    data.copy(larger, y * width * 3, y * info.width * 3, (y + 1) * info.width * 3);
  }
  return { data: larger, width, height };
}

/** The colours of what looks different and of what differs by a shade, on what is the same in grey */
const DIFFERENT = [255, 0, 160];
const SLIGHT = [90, 130, 210];
/** What is new in a picture moves its other colours a little: up to this much is a shade */
const SHADE = 12;
const GAP = 24;

/**
 * Null when each pixel is the same. Else the share of the pixels that look different, both sizes, and
 * `picture`: the old one, the new one and what differs, one under the other
 */
export async function compare(before, after) {
  const sizes = await Promise.all([before, after].map(image => sharp(image).metadata()));
  const [a, b] = sizes;
  const size = { width: Math.max(a.width, b.width), height: Math.max(a.height, b.height) };
  const [old, now] = await Promise.all([pixels(before, size), pixels(after, size)]);

  if (a.width === b.width && a.height === b.height && old.data.equals(now.data)) return null;

  const shown = Buffer.alloc(old.data.length);
  let different = 0;
  for (let i = 0; i < shown.length; i += 3) {
    const [x, y] = [(i / 3) % size.width, Math.floor(i / 3 / size.width)];
    const inBoth = x < Math.min(a.width, b.width) && y < Math.min(a.height, b.height);
    const alike = [0, 1, 2].every(c => Math.abs(old.data[i + c] - now.data[i + c]) <= SHADE);
    if (inBoth && old.data.compare(now.data, i, i + 3, i, i + 3) === 0) {
      shown.fill((old.data[i] + old.data[i + 1] + old.data[i + 2]) / 12, i, i + 3);
    } else if (inBoth && alike) {
      shown.set(SLIGHT, i);
    } else {
      different++;
      shown.set(DIFFERENT, i);
    }
  }
  const raw = { raw: { ...size, channels: 3 } };
  const picture = await sharp({
    create: {
      width: size.width,
      height: size.height * 3 + GAP * 2,
      channels: 3,
      background: '#ffffff',
    },
  })
    .composite([
      { input: before, left: 0, top: 0 },
      { input: after, left: 0, top: size.height + GAP },
      { input: shown, ...raw, left: 0, top: (size.height + GAP) * 2 },
    ])
    .png()
    .toBuffer();
  return {
    share: different / (size.width * size.height),
    from: `${a.width}×${a.height}`,
    to: `${b.width}×${b.height}`,
    picture,
  };
}

/**
 * A picture the page has, drawn with some of its channels off: what the op Channels makes of it with
 * As grey on, from the same RGBA bytes, so a switch asks the engine for nothing and shows at once.
 */
import {
  ALL_CHANNELS,
  CHANNELS,
  channelOn,
  onlyChannel,
  type ChannelSet,
} from '@shared/domain/channels';

/** Drawings kept of one picture: two views of it can have different channels on */
const KEPT = 2;

/**
 * RGBA bytes with only the channels of `set`: a colour that's off is 0, alpha that's off is 255, and
 * one channel alone is grey. `plain`: the colours at 3 bytes a pixel for when alpha is off, where
 * those in `rgba` were averaged by how opaque each pixel is
 */
export function switchedPixels(
  rgba: Uint8Array,
  count: number,
  set: ChannelSet,
  plain?: Uint8Array | null
): Uint8ClampedArray<ArrayBuffer> {
  const buffer = new ArrayBuffer(count * 4);
  // A pixel at a time: R is the lowest byte
  const out = new Uint32Array(buffer);
  const one = onlyChannel(set);
  const colours = plain && !channelOn(set, 'a') ? plain : rgba;
  const step = colours === plain ? 3 : 4;
  if (one) {
    for (let i = 0, at = CHANNELS.indexOf(one); i < count; i++, at += step)
      out[i] = 0xff000000 | (colours[at] * 0x010101);
    return new Uint8ClampedArray(buffer);
  }
  const [r, g, b, a] = CHANNELS.map(c => (channelOn(set, c) ? 255 : 0));
  for (let i = 0, at = 0; i < count; i++, at += step)
    out[i] =
      (colours[at] & r) |
      ((colours[at + 1] & g) << 8) |
      ((colours[at + 2] & b) << 16) |
      ((a ? rgba[i * 4 + 3] : 255) << 24);
  return new Uint8ClampedArray(buffer);
}

/**
 * Pixels as a picture to draw, at once. In the page's memory (`willReadFrequently`): Chrome makes a
 * canvas on the GPU smaller by another way than a bitmap, so edges moved when a channel was switched
 */
function pictureOf(pixels: ImageData): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext('2d', { willReadFrequently: true })?.putImageData(pixels, 0, 0);
  return canvas;
}

/** A picture as it is, and with some of its channels off */
export class ChannelPicture {
  private readonly made = new Map<ChannelSet, HTMLCanvasElement>();

  constructor(
    private readonly bitmap: ImageBitmap,
    private readonly rgba: Uint8Array,
    private readonly plain: Uint8Array | null = null
  ) {}

  drawn(set: ChannelSet): CanvasImageSource {
    if (set === ALL_CHANNELS) return this.bitmap;
    const held = this.made.get(set);
    if (held) return held;
    const { width, height } = this.bitmap;
    const picture = pictureOf(
      new ImageData(switchedPixels(this.rgba, width * height, set, this.plain), width, height)
    );
    for (const old of [...this.made.keys()].slice(0, this.made.size + 1 - KEPT))
      this.made.delete(old);
    this.made.set(set, picture);
    return picture;
  }

  /** Lets go of the drawings for other sets, at once: for a tile, whose drawings nobody holds */
  keep(sets: ReadonlySet<ChannelSet>) {
    for (const [set, canvas] of this.made) {
      if (sets.has(set)) continue;
      canvas.width = canvas.height = 0;
      this.made.delete(set);
    }
  }

  close() {
    this.bitmap.close();
    this.made.clear();
  }
}

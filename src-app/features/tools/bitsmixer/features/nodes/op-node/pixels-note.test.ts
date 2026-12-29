import type { PixelFormat } from '@shared/tools/bitsmixer/image-value';
import { pixelsNotes } from './pixels-note';

const picture = (format: PixelFormat, width = 8, height = 1) => ({
  format,
  width,
  height,
  alpha: ['rgba8', 'bgra8', 'rgba16'].includes(format),
});

describe('pixelsNotes', () => {
  const plane = 'image.bits.plane';
  const lowest = 'image.bits.lowest';

  it('says that the colours are those of the palette, and not of its numbers', () => {
    expect(pixelsNotes(plane, picture('index8'), { channel: 'red' }).taken).toBe('palette');
    expect(pixelsNotes(plane, picture('index8'), { channel: 'index' }).taken).toBeNull();
    expect(pixelsNotes('image.channels.split', picture('index8'), {}).taken).toBe('palette');
    expect(pixelsNotes('image.channels.split', picture('rgba8'), {}).taken).toBeNull();
  });

  it('says that Bit plane took the grey for a colour, and nothing where it refuses', () => {
    const taken = (format: PixelFormat, channel: string) =>
      pixelsNotes(plane, picture(format), { channel }).taken;
    expect(taken('grey8', 'red')).toBe('grey');
    expect(taken('grey1', 'blue')).toBe('grey');
    expect(taken('grey16', 'grey')).toBeNull();
    expect(taken('grey8', 'alpha')).toBeNull();
    expect(taken('grey8', 'index')).toBeNull();
    expect(taken('rgb8', 'red')).toBeNull();
  });

  it('says what Histogram counted for the colours', () => {
    const taken = (format: PixelFormat) =>
      pixelsNotes('image.analyse.histogram', picture(format), {}).taken;
    expect(taken('index8')).toBe('palette');
    expect(taken('grey8')).toBe('grey');
    expect(taken('grey1')).toBe('grey');
    expect(taken('rgba16')).toBeNull();
  });

  it('says that Pixels to bytes wrote the palette’s colours, but for rows as they lie', () => {
    const taken = (format: PixelFormat, to?: string) =>
      pixelsNotes('image.raw.to-bytes', picture(format), to ? { format: to } : {}).taken;
    expect(taken('index8', 'rgb565')).toBe('palette');
    expect(taken('index8', 'asIs')).toBeNull();
    expect(taken('index8')).toBeNull();
    expect(taken('grey8', 'rgb')).toBeNull();
  });

  it('says that Convolve took a palette’s colours', () => {
    expect(pixelsNotes('image.filter.convolve', picture('index8'), {}).taken).toBe('palette');
    expect(pixelsNotes('image.filter.convolve', picture('grey8'), {}).taken).toBeNull();
  });

  it('counts the bits that fill no byte', () => {
    const left = (format: PixelFormat, width: number, channels: string, bits: number) =>
      pixelsNotes(lowest, picture(format, width), { channels, bits }).bitsLeft;
    expect(left('rgb8', 8, 'rgb', 1)).toBe(0);
    expect(left('rgb8', 9, 'rgb', 1)).toBe(3);
    expect(left('rgba8', 3, 'ga', 3)).toBe(2);
    // One value a pixel, whichever colours are on
    expect(left('grey16', 9, 'rgb', 1)).toBe(1);
  });

  it('says nothing of what the op refuses', () => {
    const refused = { taken: null, bitsLeft: 0 };
    expect(pixelsNotes(lowest, picture('rgb8', 9), { channels: 'none', bits: 1 })).toEqual(refused);
    expect(pixelsNotes(lowest, picture('grey8', 9), { channels: 'a', bits: 1 })).toEqual(refused);
    expect(pixelsNotes(lowest, picture('index8', 9), { channels: 'a', bits: 1 }).bitsLeft).toBe(1);
  });
});

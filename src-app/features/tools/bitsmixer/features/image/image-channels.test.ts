import { CHANNEL_SETS, channelOn, onlyChannel } from '@shared/domain/channels';
import { switchedPixels } from './image-channels';

/** Pixels whose four channels differ, one of them under alpha 0 */
const rgba = Uint8Array.of(10, 20, 30, 40, 250, 128, 0, 255, 1, 2, 3, 0, 255, 254, 253, 127);
const plain = Uint8Array.of(11, 21, 31, 251, 129, 1, 101, 102, 103, 5, 6, 7);

const pixel = (all: ArrayLike<number>, i: number, size: number) =>
  Array.from({ length: size }, (_, c) => all[i * size + c]);

it('gives every pixel only the channels that are on, for each combination', () => {
  for (const colours of [null, plain]) {
    for (const set of CHANNEL_SETS) {
      const out = switchedPixels(rgba, 4, set, colours);
      expect(out).toHaveLength(16);
      for (let i = 0; i < 4; i++) {
        const [r, g, b, a] = pixel(rgba, i, 4);
        const from = colours && !channelOn(set, 'a') ? pixel(colours, i, 3) : [r, g, b];
        const one = onlyChannel(set);
        const value = one && { r: from[0], g: from[1], b: from[2], a }[one];
        expect([set, i, ...pixel(out, i, 4)]).toEqual(
          one
            ? [set, i, value, value, value, 255]
            : [
                set,
                i,
                channelOn(set, 'r') ? from[0] : 0,
                channelOn(set, 'g') ? from[1] : 0,
                channelOn(set, 'b') ? from[2] : 0,
                channelOn(set, 'a') ? a : 255,
              ]
        );
      }
    }
  }
});

it('leaves the bytes it reads as they are, also a part of a larger window', () => {
  const window = new Uint8Array(21);
  window.set(rgba, 3);
  const part = window.subarray(3, 19);
  expect([...switchedPixels(part, 4, 'gb')].slice(0, 4)).toEqual([0, 20, 30, 255]);
  expect([...part]).toEqual([...rgba]);
});

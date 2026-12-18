/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { Sha256 } from './sha256';

describe('a SHA-256 given a piece at a time', () => {
  it('is the digest of all the pieces, wherever they end', () => {
    const bytes = new Uint8Array(1000).map((_, i) => (i * 131 + 7) & 0xff);
    const expected = createHash('sha256').update(bytes).digest('hex');
    for (const cuts of [[], [1], [55, 56], [63, 64, 65], [100, 128, 500, 999], [0, 0, 1000]]) {
      const hasher = new Sha256();
      let at = 0;
      for (const cut of [...cuts, bytes.length]) {
        hasher.update(bytes.subarray(at, Math.max(at, cut)));
        at = Math.max(at, cut);
      }
      expect(hasher.digest()).toBe(expected);
    }
  });

  it('pads the lengths where the last block has no room for the size', () => {
    for (const size of [0, 55, 56, 63, 64, 119, 120]) {
      const bytes = new Uint8Array(size).fill(0x61);
      expect(new Sha256().update(bytes).digest()).toBe(
        createHash('sha256').update(bytes).digest('hex')
      );
    }
  });
});

/**
 * @jest-environment node
 */
import { createHash } from 'node:crypto';
import { sha256, Sha256 } from '../format/bitsmixer/sha256';
import { installHost } from './test-host';

describe('what the program gives its script', () => {
  it('has the engine compute every SHA-256, of the bytes a view shows', async () => {
    installHost({});
    const own = jest.spyOn(bineyeHost, 'sha256');
    await import('./globals');
    for (const size of [0, 55, 56, 63, 64, 65, 1 << 20]) {
      const view = new Uint8Array(size + 5).map((_, i) => (i * 131 + 7) & 0xff).subarray(3, -2);
      const expected = createHash('sha256').update(view).digest('hex');
      expect(sha256(view)).toBe(expected);
      expect(own).toHaveLastReturnedWith(expected);
      expect(new Sha256().update(view).digest()).toBe(expected);
    }
  });
});

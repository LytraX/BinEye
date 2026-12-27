/**
 * @jest-environment node
 */
import zlib from 'node:zlib';
import { crc32 } from './crc32';

it('counts the CRC-32 as zlib does', () => {
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  const bytes = Uint8Array.from({ length: 1000 }, (_, i) => (i * 37) & 0xff);
  expect(crc32(bytes)).toBe(zlib.crc32(bytes));
  expect(crc32(new Uint8Array())).toBe(0);
});

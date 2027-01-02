/** Bytes as lower-case hex, two digits each */
export function bytesToHex(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toHex?: () => string }).toHex;
  if (native) return native.call(bytes);
  let s = '';
  for (const b of bytes) s += HEX_PAIR[b];
  return s;
}

/** Random bytes as hex, from the system's own source of chance */
export const randomHex = (bytes: number): string =>
  bytesToHex(crypto.getRandomValues(new Uint8Array(bytes)));

/** The bytes of a hex text: two digits each */
export function hexToBytes(hex: string): Uint8Array {
  const native = (Uint8Array as Uint8ArrayConstructor & { fromHex?: (text: string) => Uint8Array })
    .fromHex;
  if (native && hex.length % 2 === 0 && !/[^\da-f]/i.test(hex)) return native(hex);
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Hex digits typed by a person, as clean lower-case hex; null when it isn't whole bytes of hex */
export function parseHexInput(input: string): string | null {
  let s = input.replace(/[\s:_-]/g, '');
  if (s.startsWith('0x') || s.startsWith('0X')) s = s.slice(2);
  if (!/^[0-9a-fA-F]*$/.test(s) || s.length % 2 !== 0) return null;
  return s.toLowerCase();
}

/** Bytes as hex pairs separated by spaces: `89 50 4e 47` */
export function hexPairs(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const pairs: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 4096) {
    const count = Math.min(4096, bytes.length - offset);
    for (let i = 0; i < count; i++) pairs[i] = HEX_PAIR[bytes[offset + i]];
    pairs.length = count;
    chunks.push(pairs.join(' '));
  }
  return chunks.join(' ');
}

const HEX_PAIR = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));

/** An offset as hex, at least `digits` digits */
export function hexOffset(offset: number, digits: number): string {
  return offset.toString(16).padStart(digits, '0');
}

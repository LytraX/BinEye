/** Bytes as lower-case hex, two digits each */
export function bytesToHex(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toHex?: () => string }).toHex;
  if (native) return native.call(bytes);
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/** The bytes of a hex text: two digits each */
export function hexToBytes(hex: string): Uint8Array {
  const native = (Uint8Array as Uint8ArrayConstructor & { fromHex?: (text: string) => Uint8Array })
    .fromHex;
  if (native && hex.length % 2 === 0 && !/[^\da-f]/i.test(hex)) return native(hex);
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

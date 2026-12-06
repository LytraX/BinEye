import { encodingOf } from '../encodings/encodings';
import type { InlineDataDoc } from '../../../format/bitsmixer/schema';

export function bytesToHex(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toHex?: () => string }).toHex;
  if (native) return native.call(bytes);
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function hexToBytes(hex: string): Uint8Array {
  const native = (Uint8Array as Uint8ArrayConstructor & { fromHex?: (text: string) => Uint8Array })
    .fromHex;
  if (native && hex.length % 2 === 0 && !/[^\da-f]/i.test(hex)) return native(hex);
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * An inline value's bytes; null when its text's encoding isn't one this build has (the source is
 * then shown as needing a newer BinEye)
 */
export function inlineBytes(ref: InlineDataDoc): Uint8Array | null {
  if (ref.form === 'hex') return hexToBytes(ref.value);
  const e = encodingOf(ref.encoding);
  // A CJK encoding before its chunk is here: the document loads it first (document.ts)
  if (!e || !e.ready) return null;
  const r = e.encode(ref.value);
  return r.ok ? r.bytes : null;
}

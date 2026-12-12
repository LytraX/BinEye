import { encodingOf } from '../encodings/encodings';
import type { InlineDataDoc } from '../../../format/bitsmixer/schema';
import { hexToBytes } from '../../../utils/hex';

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

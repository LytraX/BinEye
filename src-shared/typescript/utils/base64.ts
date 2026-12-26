/** Bytes as base64 (RFC 4648, section 4), on any host: a browser's, Node's, or the command line's */
export function bytesToBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (native) return native.call(bytes);
  let binary = '';
  // In pieces: spreading a whole large value would pass too many arguments
  for (let at = 0; at < bytes.length; at += 8192) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return btoa(binary);
}

/** The bytes of a base64 text, or null when it isn't one */
export function base64ToBytes(text: string): Uint8Array | null {
  const { fromBase64 } = Uint8Array as { fromBase64?: (text: string) => Uint8Array };
  try {
    if (fromBase64) return fromBase64.call(Uint8Array, text);
    return Uint8Array.from(atob(text), c => c.charCodeAt(0));
  } catch {
    return null;
  }
}

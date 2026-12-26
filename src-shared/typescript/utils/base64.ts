declare global {
  // Newer than the TypeScript library, and not in every browser yet
  interface Uint8Array {
    toBase64?(): string;
  }
  interface Uint8ArrayConstructor {
    fromBase64?(text: string): Uint8Array<ArrayBuffer>;
  }
}

/** Bytes as base64 (RFC 4648, section 4), on any host: a browser's, Node's, or the command line's */
export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.toBase64) return bytes.toBase64();
  let binary = '';
  // In pieces: spreading a whole large value would pass too many arguments
  for (let at = 0; at < bytes.length; at += 8192) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 8192));
  }
  return btoa(binary);
}

/** The bytes of a base64 text, or null when it isn't one */
export function base64ToBytes(text: string): Uint8Array | null {
  try {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text);
    return Uint8Array.from(atob(text), c => c.charCodeAt(0));
  } catch {
    return null;
  }
}

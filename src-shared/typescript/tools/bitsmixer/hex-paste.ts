/**
 * Clipboard text for the hex editor (UI.md, "The Input node's editor"):
 * - **Paste** in the hex column: hex text gives its bytes. Spaces, newlines, commas, colons,
 *   semicolons, `0x` or `\x` before a byte, and brackets around a C or JSON array are allowed:
 *   `de ad be ef`, `DEADBEEF`, `0xde, 0xad`, `{0x01, 0x02};`, `\xde\xad`, `de:ad:be:ef`. Anything else
 *   is text, pasted as its UTF-8 bytes (and the editor says so, once). The text column always
 *   pastes text.
 * - **Copy** gives the selection as hex pairs (`de ad be ef`) from the hex column, and as text from
 *   the text column.
 */

/** The bytes of pasted hex text, or null when it isn't hex */
export function parseHexPaste(text: string): Uint8Array | null {
  let s = text.trim();
  if (!s) return null;
  // A C or JSON array: its brackets and a trailing semicolon go
  s = s.replace(/^[[{(]\s*/, '').replace(/\s*[\]})]\s*;?\s*$/, '');
  const tokens = s.split(/[\s,;:]+/).filter(Boolean);
  if (!tokens.length) return null;
  let hex = '';
  for (const raw of tokens) {
    // `\xde\xad` in one token: each `\x` is a byte
    if (/^(\\x[0-9a-fA-F]{1,2})+$/.test(raw)) {
      for (const m of raw.matchAll(/\\x([0-9a-fA-F]{1,2})/g)) hex += m[1].padStart(2, '0');
      continue;
    }
    const prefixed = /^0[xX]/.test(raw);
    const t = prefixed ? raw.slice(2) : raw.replace(/^[hH]/, '');
    if (!/^[0-9a-fA-F]+$/.test(t)) return null;
    // `0x1` is the byte 01; an odd count of digits without a prefix isn't bytes
    if (t.length % 2 !== 0) {
      if (prefixed && t.length === 1) hex += `0${t}`;
      else return null;
      continue;
    }
    hex += t;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Bytes as the hex column's copy: lower-case pairs, a space between bytes */
export function hexCopyText(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) {
    if (i) s += ' ';
    s += bytes[i].toString(16).padStart(2, '0');
  }
  return s;
}

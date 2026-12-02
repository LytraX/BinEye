/** RFC 9535 2.7: a name in a normalized path, `['...']` with its escapes. */
export function normalizedName(name: string): string {
  let out = "['";
  for (const ch of name) {
    const c = ch.codePointAt(0) ?? 0;
    if (ch === '\b') out += '\\b';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (ch === "'") out += "\\'";
    else if (ch === '\\') out += '\\\\';
    else if (c < 0x20) out += '\\u' + c.toString(16).padStart(4, '0');
    else out += ch;
  }
  return out + "']";
}

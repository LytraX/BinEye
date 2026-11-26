/**
 * The text of a YAML or TOML scalar, read from its bytes in the record (task 124; ENGINE.md,
 * "Records"): the page's side of the engine's `record/scalar_text.cpp`, held to the same cases
 * (`scalar-text.test.ts`). The parsers keep each scalar as the range it was written in; its style
 * (`STYLE` in record.ts) says how it's read. `whole` false: the bytes are cut short (a row's
 * preview) and are read as far as they go.
 */

/** A scalar's style (record.h, `style`): bits 0..2 the value's, 3..5 the name's */
export const STYLE = {
  plain: 0,
  single: 1,
  double: 2,
  literal: 3,
  folded: 4,
  /** A name only: YAML's empty (null) name, whose text is "" */
  emptyKey: 5,
  valueMask: 7,
  keyShift: 3,
  dateShift: 6,
  tagged: 1 << 9,
  anchored: 1 << 10,
  complexKey: 1 << 11,
  nonFinite: 1 << 12,
} as const;

/** A TOML date-time's kind (bits 6..8): 1 offset date-time, 2 local date-time, 3 local date, 4 local time */
export type DateKind = 0 | 1 | 2 | 3 | 4;

const isWhite = (c: string) => c === ' ' || c === '\t';
const isBreak = (c: string) => c === '\n' || c === '\r';

function pastBreak(s: string, i: number): number {
  return s[i] === '\r' && s[i + 1] === '\n' ? i + 2 : i + 1;
}

function hexAt(s: string, i: number, n: number): number {
  const h = s.slice(i, i + n);
  return h.length === n && /^[0-9a-fA-F]+$/.test(h) ? parseInt(h, 16) : -1;
}

function codePoint(cp: number): string {
  if ((cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff || cp < 0) return '�';
  return String.fromCodePoint(cp);
}

// ---- YAML ----------------------------------------------------------------------------------------

const YAML_ESCAPES: Record<string, string> = {
  '0': '\0',
  a: '\x07',
  b: '\b',
  t: '\t',
  '\t': '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  e: '\x1b',
  ' ': ' ',
  N: '\u0085',
  _: ' ',
  L: ' ',
  P: ' ',
};

/** A flow scalar folded (YAML 1.2.2 7.3, 7.4), with its escapes when double-quoted */
function flowText(s: string, single: boolean, double: boolean): string {
  let out = '';
  let keep = 0;
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (isBreak(c)) {
      out = out.slice(0, keep);
      let breaks = 0;
      for (;;) {
        i = pastBreak(s, i);
        breaks++;
        while (i < s.length && isWhite(s[i])) i++;
        if (i < s.length && isBreak(s[i])) continue;
        break;
      }
      out += breaks === 1 ? ' ' : '\n'.repeat(breaks - 1);
      keep = out.length;
      continue;
    }
    if (double && c === '\\' && i + 1 < s.length) {
      const e = s[i + 1];
      if (isBreak(e)) {
        i = pastBreak(s, i + 1);
        for (;;) {
          while (i < s.length && isWhite(s[i])) i++;
          if (i < s.length && isBreak(s[i])) {
            out += '\n';
            i = pastBreak(s, i);
            continue;
          }
          break;
        }
        keep = out.length;
        continue;
      }
      i += 2;
      if (e in YAML_ESCAPES) out += YAML_ESCAPES[e];
      else if (e === 'x' || e === 'u' || e === 'U') {
        const n = e === 'x' ? 2 : e === 'u' ? 4 : 8;
        let v = hexAt(s, i, n);
        if (v < 0) {
          // Only a preview cut short has one: it ends there
          out += '�';
          i = s.length;
        } else {
          i += n;
          if (e === 'u' && v >= 0xd800 && v <= 0xdbff && s[i] === '\\' && s[i + 1] === 'u') {
            const lo = hexAt(s, i + 2, 4);
            if (lo >= 0xdc00 && lo <= 0xdfff) {
              v = 0x10000 + ((v - 0xd800) << 10) + (lo - 0xdc00);
              i += 6;
            }
          }
          out += codePoint(v);
        }
      } else out += e;
      keep = out.length;
      continue;
    }
    if (single && c === "'" && s[i + 1] === "'") {
      out += "'";
      i += 2;
      keep = out.length;
      continue;
    }
    out += c;
    if (!isWhite(c)) keep = out.length;
    i++;
  }
  return out;
}

/** A block scalar (8.1): from its indicator; `indent` its content's (0: the first line's) */
function blockText(raw: string, folded: boolean, indent: number): string {
  let chomp: 'clip' | 'strip' | 'keep' = 'clip';
  let i = 1;
  for (let k = 0; k < 2 && i < raw.length; k++, i++) {
    if (raw[i] === '-') chomp = 'strip';
    else if (raw[i] === '+') chomp = 'keep';
    else if (!(raw[i] >= '1' && raw[i] <= '9')) break;
  }
  while (i < raw.length && !isBreak(raw[i])) i++;
  if (i < raw.length) i = pastBreak(raw, i);
  const raws: string[] = [];
  while (i < raw.length) {
    const start = i;
    while (i < raw.length && !isBreak(raw[i])) i++;
    raws.push(raw.slice(start, i));
    if (i < raw.length) i = pastBreak(raw, i);
  }
  if (indent === 0) {
    let most = 0;
    let found = false;
    for (const l of raws) {
      let spaces = 0;
      while (spaces < l.length && l[spaces] === ' ') spaces++;
      if (spaces < l.length) {
        indent = spaces;
        found = true;
        break;
      }
      most = Math.max(most, spaces);
    }
    if (!found) indent = most;
  }
  const lines = raws.map(l => {
    let spaces = 0;
    while (spaces < l.length && spaces < indent && l[spaces] === ' ') spaces++;
    return l.slice(spaces);
  });
  let last = -1;
  for (let k = lines.length - 1; k >= 0; k--) {
    if (lines[k] !== '') {
      last = k;
      break;
    }
  }
  if (last < 0) return chomp === 'keep' ? '\n'.repeat(lines.length) : '';
  let out = '';
  if (!folded) {
    out = lines.slice(0, last + 1).join('\n');
  } else {
    let prev = -1;
    let empties = 0;
    for (let k = 0; k <= last; k++) {
      const l = lines[k];
      if (l === '') {
        empties++;
        continue;
      }
      const cur = l[0] === ' ' || l[0] === '\t' ? 1 : 0;
      if (prev < 0) out += '\n'.repeat(empties);
      else if (prev === 0 && cur === 0) out += empties ? '\n'.repeat(empties) : ' ';
      else out += '\n'.repeat(empties + 1);
      out += l;
      prev = cur;
      empties = 0;
    }
  }
  if (chomp === 'strip') return out;
  out += '\n';
  if (chomp === 'keep') out += '\n'.repeat(lines.length - last - 1);
  return out;
}

/** A YAML scalar's text from its raw text (a quoted one with its quotes, a block one from `|`) */
export function yamlScalarText(raw: string, style: number, indent: number, whole = true): string {
  switch (style) {
    case STYLE.single:
    case STYLE.double: {
      const body = raw.slice(1, whole && raw.length >= 2 ? -1 : undefined);
      return flowText(body, style === STYLE.single, style === STYLE.double);
    }
    case STYLE.literal:
    case STYLE.folded:
      return raw ? blockText(raw, style === STYLE.folded, indent) : '';
    case STYLE.emptyKey:
      return '';
    default:
      return flowText(raw, false, false);
  }
}

/** What a plain YAML scalar is under the core schema (10.3.2) */
export function yamlResolve(
  t: string
): 'null' | 'true' | 'false' | 'int' | 'float' | 'inf' | 'nan' | 'string' {
  if (t === '' || t === '~' || /^(null|Null|NULL)$/.test(t)) return 'null';
  if (/^(true|True|TRUE)$/.test(t)) return 'true';
  if (/^(false|False|FALSE)$/.test(t)) return 'false';
  if (/^(0o[0-7]+|0x[0-9a-fA-F]+|[-+]?[0-9]+)$/.test(t)) return 'int';
  if (/^[-+]?(\.inf|\.Inf|\.INF)$/.test(t)) return 'inf';
  if (/^(\.nan|\.NaN|\.NAN)$/.test(t)) return 'nan';
  if (/^[-+]?(\.[0-9]+|[0-9]+(\.[0-9]*)?)([eE][-+]?[0-9]+)?$/.test(t)) return 'float';
  return 'string';
}

function toDecimal(digits: string, base: number): string {
  let v = 0n;
  const b = BigInt(base);
  for (const c of digits) {
    const d = parseInt(c, 16);
    if (Number.isNaN(d) || d >= base) continue;
    v = v * b + BigInt(d);
  }
  return v.toString();
}

/** A YAML number's text as JSON writes it, or null for .inf and .nan */
export function yamlJsonNumber(t: string): string | null {
  const r = yamlResolve(t);
  if (r === 'inf' || r === 'nan') return null;
  if (/^0[ox]/.test(t)) return toDecimal(t.slice(2), t[1] === 'o' ? 8 : 16);
  let u = t;
  let out = '';
  if (u[0] === '-' || u[0] === '+') {
    if (u[0] === '-') out = '-';
    u = u.slice(1);
  }
  const m = /^([0-9]*)(\.([0-9]*))?(.*)$/.exec(u);
  if (!m) return t;
  const int = m[1].replace(/^0+(?=.)/, '');
  if (m[2] === undefined && m[4] === '' && int === '0') return '0';
  out += int === '' ? '0' : int;
  if (m[2] !== undefined) out += '.' + (m[3] === '' ? '0' : m[3]);
  return out + m[4];
}

// ---- TOML ----------------------------------------------------------------------------------------

function basicText(s: string, multiline: boolean): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c !== '\\' || i + 1 >= s.length) {
      if (c === '\r' && s[i + 1] === '\n') {
        i++;
        continue;
      }
      out += c;
      i++;
      continue;
    }
    const e = s[i + 1];
    if (multiline && (isWhite(e) || isBreak(e))) {
      let j = i + 1;
      while (j < s.length && isWhite(s[j])) j++;
      if (j < s.length && isBreak(s[j])) {
        while (j < s.length && (isWhite(s[j]) || isBreak(s[j]))) j++;
        i = j;
        continue;
      }
    }
    i += 2;
    switch (e) {
      case 'b':
        out += '\b';
        break;
      case 't':
        out += '\t';
        break;
      case 'n':
        out += '\n';
        break;
      case 'f':
        out += '\f';
        break;
      case 'r':
        out += '\r';
        break;
      case 'e':
        out += '\x1b';
        break;
      case 'u':
      case 'U':
      case 'x': {
        const n = e === 'x' ? 2 : e === 'u' ? 4 : 8;
        const v = hexAt(s, i, n);
        if (v < 0) {
          out += '�';
          i = s.length;
        } else {
          i += n;
          out += codePoint(v);
        }
        break;
      }
      default:
        out += e;
    }
  }
  return out;
}

function trimFirstBreak(s: string): string {
  if (s.startsWith('\n')) return s.slice(1);
  if (s.startsWith('\r\n')) return s.slice(2);
  return s;
}

/** A TOML string's text from its raw text with its quotes; a bare key is its own text */
export function tomlStringText(raw: string, style: number, whole = true): string {
  const cut = (n: number) =>
    raw.slice(n, whole && raw.length >= 2 * n ? raw.length - n : undefined);
  switch (style) {
    case STYLE.single:
      return cut(1);
    case STYLE.double:
      return basicText(cut(1), false);
    case STYLE.literal:
      return trimFirstBreak(cut(3)).replace(/\r\n/g, '\n');
    case STYLE.folded:
      return basicText(trimFirstBreak(cut(3)), true);
    default:
      return raw;
  }
}

/** A TOML number's text as JSON writes it, or null for inf and nan */
export function tomlJsonNumber(raw: string): string | null {
  let u = raw.replace(/_/g, '');
  let negative = false;
  if (u[0] === '+' || u[0] === '-') {
    negative = u[0] === '-';
    u = u.slice(1);
  }
  if (u === 'inf' || u === 'nan') return null;
  if (/^0[xob]/.test(u)) return toDecimal(u.slice(2), u[1] === 'x' ? 16 : u[1] === 'o' ? 8 : 2);
  if (u === '0') return '0';
  return (negative ? '-' : '') + u;
}

// ---- JSON5 (task 127) ------------------------------------------------------------------------------

const JSON5_ESCAPES: Record<string, string> = {
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
  '0': '\0',
};

/** Past the line continuations at s[i] (a backslash before LF, CR, CR LF, U+2028 or U+2029) */
function pastContinuations(s: string, i: number): number {
  while (s[i] === '\\') {
    const e = s[i + 1];
    if (e === '\n' || e === '\u2028' || e === '\u2029') i += 2;
    else if (e === '\r') i += s[i + 2] === '\n' ? 3 : 2;
    else break;
  }
  return i;
}

/**
 * \uHHHH at s[i] (s[i] the backslash): its code point (a pair joined, past line continuations in
 * a string, which add no code unit) and where it ends; null when it isn't one
 */
function unicodeEscape(
  s: string,
  i: number,
  continuations: boolean
): { cp: number; end: number } | null {
  const v = hexAt(s, i + 2, 4);
  if (v < 0) return null;
  const end = i + 6;
  if (v < 0xd800 || v > 0xdbff) return { cp: v, end };
  const j = continuations ? pastContinuations(s, end) : end;
  if (s[j] === '\\' && s[j + 1] === 'u') {
    const lo = hexAt(s, j + 2, 4);
    if (lo >= 0xdc00 && lo <= 0xdfff) {
      return { cp: 0x10000 + ((v - 0xd800) << 10) + (lo - 0xdc00), end: j + 6 };
    }
  }
  return { cp: v, end };
}

/**
 * A JSON5 string's text (JSON5 1.0 5; the engine's json5::stringText): `raw` with its quotes,
 * single or double. `whole` false: cut short, read as far as it goes
 */
export function json5StringText(raw: string, whole = true): string {
  const s = raw.slice(1, whole ? raw.length - 1 : raw.length);
  let out = '';
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c !== '\\' || i + 1 >= s.length) {
      out += c;
      i++;
      continue;
    }
    const e = s[i + 1];
    if (e in JSON5_ESCAPES) {
      out += JSON5_ESCAPES[e];
      i += 2;
    } else if (e === 'x') {
      const v = hexAt(s, i + 2, 2);
      if (v >= 0) out += String.fromCharCode(v);
      i += v >= 0 ? 4 : 2;
    } else if (e === 'u') {
      const u = unicodeEscape(s, i, true);
      if (u) {
        out += codePoint(u.cp);
        i = u.end;
      } else {
        i += 2;
      }
    } else if (e === '\n' || e === '\u2028' || e === '\u2029') {
      i += 2; // a line continuation
    } else if (e === '\r') {
      i += s[i + 2] === '\n' ? 3 : 2;
    } else {
      // Any other character is itself (a character past the BMP is two code units)
      const cp = s.codePointAt(i + 1) ?? 0;
      out += String.fromCodePoint(cp);
      i += cp > 0xffff ? 3 : 2;
    }
  }
  return out;
}

/** A JSON5 member's name: an identifier (style plain: its \uHHHH escapes read) or a string */
export function json5KeyText(raw: string, style: number, whole = true): string {
  if (style !== STYLE.plain) return json5StringText(raw, whole);
  let out = '';
  for (let i = 0; i < raw.length; ) {
    if (raw[i] === '\\' && raw[i + 1] === 'u') {
      const u = unicodeEscape(raw, i, false);
      if (u) {
        out += codePoint(u.cp);
        i = u.end;
        continue;
      }
    }
    out += raw[i++];
  }
  return out;
}

/**
 * A JSON5 number as JSON writes it (the engine's json5::jsonNumber): `0x1F` 31 (exact past 2^53),
 * `+1` 1, `.5` 0.5, `5.` 5, `5.e3` 5e3; null for Infinity and NaN
 */
export function json5JsonNumber(raw: string): string | null {
  let t = raw;
  let out = '';
  if (t[0] === '-' || t[0] === '+') {
    if (t[0] === '-') out = '-';
    t = t.slice(1);
  }
  if (t === '' || t[0] === 'I' || t[0] === 'N') return null;
  if (/^0[xX]/.test(t)) return out + toDecimal(t.slice(2), 16);
  if (t[0] === '.') out += '0';
  for (let i = 0; i < t.length; i++) {
    // A dot with no digit after it is dropped
    if (t[i] === '.' && (i + 1 === t.length || t[i + 1] === 'e' || t[i + 1] === 'E')) continue;
    out += t[i];
  }
  return out;
}

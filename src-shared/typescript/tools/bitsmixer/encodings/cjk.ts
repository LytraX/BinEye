/**
 * The CJK encodings on the page (task 135; ENGINE.md, "Text encodings"): WHATWG's decoders and
 * encoders for Shift_JIS, EUC-JP, ISO-2022-JP, GBK, gb18030, Big5 and EUC-KR, on its indexes
 * (cjk-tables.gen.ts, the engine's too). This module and its tables are a chunk of their own:
 * encodings.ts loads it when a CJK encoding is first used (`loadEncoding`), so the page's first
 * load doesn't carry them. An index is expanded, and an encoder's reverse lookup built, on first use.
 *
 * The error units are the engine's (text/codec.h): the bytes a decoder took for an error; the
 * bytes it gives back to the queue ("restore") are read again after it. Every character also has
 * its bytes ([start, end)), which a view needs: a character here is 1, 2 or 4 bytes, and
 * ISO-2022-JP's escape sequences take bytes and write nothing.
 *
 * Plain TypeScript: no app imports.
 */
import {
  CJK_INDEXES,
  GB18030_RANGE_CODE_POINTS,
  GB18030_RANGE_POINTERS,
  ISO_2022_JP_KATAKANA,
} from './cjk-tables.gen';
import type { CjkKind, Decoded, DecodedSegment, Encoded } from './encodings';

// ---- the indexes -------------------------------------------------------------------------------

type IndexName = keyof typeof CJK_INDEXES;
const expanded = new Map<IndexName, Int32Array>();

function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** An index's code points by pointer (-1: none), from the compact form (gen-tables.ts) */
function indexOf(name: IndexName): Int32Array {
  let t = expanded.get(name);
  if (t) return t;
  const { pointers, data: b64 } = CJK_INDEXES[name];
  const data = fromBase64(b64);
  t = new Int32Array(pointers);
  let at = 0;
  let prev = 0;
  for (let p = 0; p < pointers; p++) {
    let z = 0;
    let shift = 1;
    for (;;) {
      const b = data[at++];
      z += (b & 0x7f) * shift;
      if (b < 0x80) break;
      shift *= 128;
    }
    if (z === 0) {
      t[p] = -1;
      continue;
    }
    z -= 1;
    prev += z % 2 ? -(z + 1) / 2 : z / 2;
    t[p] = prev;
  }
  expanded.set(name, t);
  return t;
}

function at(t: Int32Array, pointer: number): number {
  return pointer >= 0 && pointer < t.length ? t[pointer] : -1;
}

/** index gb18030 ranges code point (-1: none) */
export function gbRangesCodePoint(pointer: number): number {
  if ((pointer > 39419 && pointer < 189000) || pointer > 1237575) return -1;
  if (pointer === 7457) return 0xe7c7;
  const P = GB18030_RANGE_POINTERS;
  let lo = 0;
  let hi = P.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (P[mid] <= pointer) lo = mid;
    else hi = mid - 1;
  }
  return GB18030_RANGE_CODE_POINTS[lo] + pointer - P[lo];
}

/** index gb18030 ranges pointer */
export function gbRangesPointer(cp: number): number {
  if (cp === 0xe7c7) return 7457;
  const C = GB18030_RANGE_CODE_POINTS;
  let lo = 0;
  let hi = C.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (C[mid] <= cp) lo = mid;
    else hi = mid - 1;
  }
  return GB18030_RANGE_POINTERS[lo] + cp - C[lo];
}

// ---- the reverse lookups (the standard's index pointer and its variants) ------------------------

type Back = 'jis0208' | 'shift_jis' | 'gb18030' | 'big5' | 'euc-kr';
const reverses = new Map<Back, (cp: number) => number>();

function reverse(b: Back): (cp: number) => number {
  const r = reverses.get(b);
  if (r) return r;
  let t: Int32Array;
  let from = 0;
  let skip: [number, number] | null = null;
  let last: number[] = [];
  switch (b) {
    case 'jis0208':
      t = indexOf('jis0208');
      break;
    case 'shift_jis':
      // index Shift_JIS pointer: jis0208 without pointers 8272 to 8835
      t = indexOf('jis0208');
      skip = [8272, 8835];
      break;
    case 'gb18030':
      t = indexOf('gb18030');
      break;
    case 'big5':
      // index Big5 pointer: none below (0xA1 - 0x81) * 157, the last pointer for these six
      t = indexOf('big5');
      from = (0xa1 - 0x81) * 157;
      last = [0x2550, 0x255e, 0x2561, 0x256a, 0x5341, 0x5345];
      break;
    default:
      t = indexOf('euc-kr');
  }
  const bmp = new Uint16Array(0x10000); // pointer + 1
  const far = new Map<number, number>();
  for (let p = from; p < t.length; p++) {
    if (skip && p >= skip[0] && p <= skip[1]) continue;
    const cp = t[p];
    if (cp < 0) continue;
    const isLast = last.includes(cp);
    if (cp < 0x10000) {
      if (bmp[cp] === 0 || isLast) bmp[cp] = p + 1;
    } else if (!far.has(cp) || isLast) {
      far.set(cp, p);
    }
  }
  const fn = (cp: number) => (cp < 0x10000 ? bmp[cp] - 1 : (far.get(cp) ?? -1));
  reverses.set(b, fn);
  return fn;
}

const GB_SIDE = new Map<number, number>([
  [0xe78d, 0xa6d9],
  [0xe78e, 0xa6da],
  [0xe78f, 0xa6db],
  [0xe790, 0xa6dc],
  [0xe791, 0xa6dd],
  [0xe792, 0xa6de],
  [0xe793, 0xa6df],
  [0xe794, 0xa6ec],
  [0xe795, 0xa6ed],
  [0xe796, 0xa6f3],
  [0xe81e, 0xfe59],
  [0xe826, 0xfe61],
  [0xe82b, 0xfe66],
  [0xe82c, 0xfe67],
  [0xe832, 0xfe6d],
  [0xe843, 0xfe7e],
  [0xe854, 0xfe90],
  [0xe864, 0xfea0],
]);

// ---- the decoders -------------------------------------------------------------------------------

/** ISO-2022-JP's decoder states */
const J = { Ascii: 0, Roman: 1, Katakana: 2, Lead: 3, Trail: 4, EscStart: 5, Esc: 6 } as const;
type JState = (typeof J)[keyof typeof J];

/** A decoder's output: a code point (cp >= 0) or an error unit (cp -1), each with its bytes */
type Emit = (cp: number, start: number, end: number) => void;

/**
 * Runs a decoder over bytes. `held` is the sequence read so far (from `hs`, `hn` bytes, this byte
 * last); a step returns a code point (or two, Big5), an error of the first k held bytes (the rest
 * read again), or nothing (more to come)
 */
function run(kind: CjkKind, bytes: Uint8Array, emit: Emit): void {
  const n = bytes.length;
  let i = 0;
  let hs = 0;
  let hn = 0;
  const out = (cp: number) => {
    emit(cp, hs, hs + hn);
    hn = 0;
  };
  const error = (k: number) => {
    emit(-1, hs, hs + k);
    // The rest of the held bytes go back to the queue
    i = hs + k;
    hn = 0;
  };
  const h = (j: number) => bytes[hs + j];

  // ISO-2022-JP's state
  let js: JState = J.Ascii;
  let jout: JState = J.Ascii;
  let output = false;

  const jis = kind === 'shift_jis' || kind === 'euc-jp' || kind === 'iso-2022-jp';
  const idx = jis
    ? indexOf('jis0208')
    : kind === 'big5'
      ? indexOf('big5')
      : kind === 'euc-kr'
        ? indexOf('euc-kr')
        : indexOf('gb18030');
  const idx2 = kind === 'euc-jp' ? indexOf('jis0212') : idx;

  const step = (b: number): void => {
    switch (kind) {
      case 'shift_jis': {
        if (hn === 1) {
          if (b <= 0x80) return out(b);
          if (b >= 0xa1 && b <= 0xdf) return out(0xff61 - 0xa1 + b);
          if ((b >= 0x81 && b <= 0x9f) || (b >= 0xe0 && b <= 0xfc)) return;
          return error(1);
        }
        const lead = h(0);
        let pointer = -1;
        if ((b >= 0x40 && b <= 0x7e) || (b >= 0x80 && b <= 0xfc))
          pointer = (lead - (lead < 0xa0 ? 0x81 : 0xc1)) * 188 + b - (b < 0x7f ? 0x40 : 0x41);
        if (pointer >= 8836 && pointer <= 10715) return out(0xe000 - 8836 + pointer);
        const cp = at(idx, pointer);
        if (cp >= 0) return out(cp);
        return error(b < 0x80 ? 1 : 2);
      }
      case 'euc-jp': {
        if (hn === 1) {
          if (b < 0x80) return out(b);
          if (b === 0x8e || b === 0x8f || (b >= 0xa1 && b <= 0xfe)) return;
          return error(1);
        }
        if (hn === 2 && h(0) === 0x8e && b >= 0xa1 && b <= 0xdf) return out(0xff61 - 0xa1 + b);
        if (hn === 2 && h(0) === 0x8f && b >= 0xa1 && b <= 0xfe) return;
        const lead = h(hn - 2);
        let cp = -1;
        if (lead >= 0xa1 && lead <= 0xfe && b >= 0xa1 && b <= 0xfe)
          cp = at(hn === 3 ? idx2 : idx, (lead - 0xa1) * 94 + b - 0xa1);
        if (cp >= 0) return out(cp);
        return error(b < 0x80 ? hn - 1 : hn);
      }
      case 'iso-2022-jp':
        switch (js) {
          case J.Ascii:
          case J.Roman:
          case J.Katakana:
          case J.Lead:
            if (b === 0x1b) {
              js = J.EscStart;
              return;
            }
            if (js === J.Ascii && b <= 0x7f && b !== 0x0e && b !== 0x0f) {
              output = false;
              return out(b);
            }
            if (js === J.Roman && b <= 0x7f && b !== 0x0e && b !== 0x0f) {
              output = false;
              return out(b === 0x5c ? 0xa5 : b === 0x7e ? 0x203e : b);
            }
            if (js === J.Katakana && b >= 0x21 && b <= 0x5f) {
              output = false;
              return out(0xff61 - 0x21 + b);
            }
            if (js === J.Lead && b >= 0x21 && b <= 0x7e) {
              output = false;
              js = J.Trail;
              return;
            }
            output = false;
            return error(hn);
          case J.Trail: {
            // An escape: the lead alone is the unit, the escape read again (it starts its own)
            js = J.Lead;
            if (b === 0x1b) return error(1);
            if (b >= 0x21 && b <= 0x7e) {
              const cp = at(idx, (h(0) - 0x21) * 94 + b - 0x21);
              if (cp >= 0) return out(cp);
            }
            return error(hn);
          }
          case J.EscStart:
            if (b === 0x24 || b === 0x28) {
              js = J.Esc;
              return;
            }
            output = false;
            js = jout;
            return error(1);
          case J.Esc: {
            const lead = h(1);
            let st: JState | -1 = -1;
            if (lead === 0x28 && b === 0x42) st = J.Ascii;
            else if (lead === 0x28 && b === 0x4a) st = J.Roman;
            else if (lead === 0x28 && b === 0x49) st = J.Katakana;
            else if (lead === 0x24 && (b === 0x40 || b === 0x42)) st = J.Lead;
            if (st !== -1) {
              js = jout = st;
              const was = output;
              output = true;
              if (was) return error(hn);
              hn = 0; // taken, nothing written
              return;
            }
            output = false;
            js = jout;
            return error(1);
          }
        }
        return;
      case 'gbk':
      case 'gb18030': {
        if (hn === 1) {
          if (b < 0x80) return out(b);
          if (b === 0x80) return out(0x20ac);
          if (b >= 0x81 && b <= 0xfe) return;
          return error(1);
        }
        const first = h(0);
        if (hn === 2) {
          if (b >= 0x30 && b <= 0x39) return;
          let pointer = -1;
          if ((b >= 0x40 && b <= 0x7e) || (b >= 0x80 && b <= 0xfe))
            pointer = (first - 0x81) * 190 + b - (b < 0x7f ? 0x40 : 0x41);
          const cp = at(idx, pointer);
          if (cp >= 0) return out(cp);
          return error(b < 0x80 ? 1 : 2);
        }
        if (hn === 3) {
          if (b >= 0x81 && b <= 0xfe) return;
          return error(1);
        }
        if (b < 0x30 || b > 0x39) return error(1);
        const cp = gbRangesCodePoint(
          (first - 0x81) * 12600 + (h(1) - 0x30) * 1260 + (h(2) - 0x81) * 10 + b - 0x30
        );
        if (cp < 0) return error(hn);
        return out(cp);
      }
      case 'big5': {
        if (hn === 1) {
          if (b < 0x80) return out(b);
          if (b >= 0x81 && b <= 0xfe) return;
          return error(1);
        }
        let pointer = -1;
        if ((b >= 0x40 && b <= 0x7e) || (b >= 0xa1 && b <= 0xfe))
          pointer = (h(0) - 0x81) * 157 + b - (b < 0x7f ? 0x40 : 0x62);
        if (pointer === 1133 || pointer === 1135 || pointer === 1164 || pointer === 1166) {
          // Two code points: the first has no bytes of its own, the second the pair's
          emit(pointer < 1164 ? 0xca : 0xea, hs, hs);
          return out(pointer === 1133 || pointer === 1164 ? 0x304 : 0x30c);
        }
        const cp = at(idx, pointer);
        if (cp >= 0) return out(cp);
        return error(b < 0x80 ? 1 : 2);
      }
      case 'euc-kr': {
        if (hn === 1) {
          if (b < 0x80) return out(b);
          if (b >= 0x81 && b <= 0xfe) return;
          return error(1);
        }
        let pointer = -1;
        if (b >= 0x41 && b <= 0xfe) pointer = (h(0) - 0x81) * 190 + b - 0x41;
        const cp = at(idx, pointer);
        if (cp >= 0) return out(cp);
        return error(b < 0x80 ? 1 : 2);
      }
    }
  };

  while (i < n) {
    const b = bytes[i++];
    if (hn === 0) hs = i - 1;
    hn++;
    step(b);
  }
  // The end: what's held is one unit (ISO-2022-JP's half an escape gives its other bytes back)
  while (hn > 0) {
    if (kind === 'iso-2022-jp') {
      // The steps set it (a closure: the compiler doesn't follow)
      const state = js as JState;
      if (state === J.Esc) {
        output = false;
        js = jout;
        error(1);
        while (i < n) {
          const b = bytes[i++];
          if (hn === 0) hs = i - 1;
          hn++;
          step(b);
        }
        continue;
      }
      if (state === J.Trail) js = J.Lead;
      if (state === J.EscStart) {
        output = false;
        js = jout;
      }
    }
    error(hn);
  }
}

/** The code points of bytes, or null when they hold an error (a quick check: round trips) */
export function decodeCodePoints(kind: CjkKind, bytes: Uint8Array): number[] | null {
  const out: number[] = [];
  let ok = true;
  run(kind, bytes, cp => {
    if (cp < 0) ok = false;
    else out.push(cp);
  });
  return ok ? out : null;
}

/** Decodes bytes in a CJK encoding: the segments (each character's bytes too) and the units */
export function decodeCjk(kind: CjkKind, bytes: Uint8Array): Decoded {
  return decodeCjkRange(kind, bytes, 0, Infinity).decoded;
}

/**
 * Decodes `bytes` and keeps what starts in [from, to): the Text view's block, decoded after the
 * context before it (the previous block's bytes from where a decoder starts afresh) and with the
 * next block's first bytes after it. Offsets in the result are from `from`: `skip` is where the
 * context's last character ends (the bytes before it are that character's), `end` is `to`, or
 * where the last kept character ends when it takes the next block's first bytes. So ranges side by
 * side meet: no byte is in two, none in neither (ISO-2022-JP's escapes are in the range they're in)
 */
export function decodeCjkRange(
  kind: CjkKind,
  bytes: Uint8Array,
  from: number,
  to: number
): { decoded: Decoded; skip: number; end: number } {
  const segments: DecodedSegment[] = [];
  const units: [number, number][] = [];
  let badBytes = 0;
  let codes: number[] = [];
  let starts: number[] = [];
  let ends: number[] = [];
  // Where the characters that start before `from` end, and the last kept one ends
  let before = from;
  let last = from;
  // Offsets in the result are from `from`
  const base = Number.isFinite(from) ? from : 0;
  const all: string[] = [];
  const flush = () => {
    if (!codes.length) return;
    let text = '';
    for (let k = 0; k < codes.length; k += 8192)
      text += String.fromCodePoint(...codes.slice(k, k + 8192));
    segments.push({
      kind: 'text',
      text,
      start: starts[0],
      end: ends[ends.length - 1],
      starts,
      ends,
    });
    all.push(text);
    codes = [];
    starts = [];
    ends = [];
  };
  // A run of bad units next to each other: one segment, its bytes sliced once
  let bad: { start: number; end: number } | null = null;
  const flushBad = () => {
    if (!bad) return;
    segments.push({
      kind: 'bad',
      bytes: bytes.slice(bad.start + base, bad.end + base),
      start: bad.start,
      end: bad.end,
    });
    bad = null;
  };
  run(kind, bytes, (cp, s, e) => {
    // Big5's first of two code points has the second's start: they're kept together
    if (s < from) before = Math.max(before, e);
    if (s < from || s >= to) return;
    last = Math.max(last, e);
    if (cp >= 0) {
      flushBad();
      codes.push(cp);
      starts.push(s - base);
      ends.push(e - base);
      return;
    }
    flush();
    const unit: [number, number] = [s - base, e - base];
    units.push(unit);
    badBytes += e - s;
    if (bad && bad.end === unit[0] && e > s) {
      bad.end = unit[1];
    } else {
      flushBad();
      bad = { start: unit[0], end: unit[1] };
      all.push('�');
    }
  });
  flush();
  flushBad();
  // The range's bytes: from where the context's last character ends to its own end, or past it
  // when its last character takes the next bytes (an escape's bytes between are the range's)
  const top = Math.min(to, bytes.length);
  return {
    decoded: { text: all.join(''), segments, badBytes, units },
    skip: Math.min(before, top) - from,
    end: Math.max(last, top, before) - from,
  };
}

// ---- the encoders -------------------------------------------------------------------------------

/** A CJK encoder: one code point's bytes (or none it can't hold), with its state; then the end */
export interface CjkEncoder {
  /** Bytes written (before an error too: ISO-2022-JP's return to ASCII), and whether it held it */
  step(cp: number): { bytes: number[]; ok: boolean };
  finish(): number[];
}

export function cjkEncoder(kind: CjkKind): CjkEncoder {
  if (kind === 'iso-2022-jp') {
    const back = reverse('jis0208');
    let st: 'ascii' | 'roman' | 'jis' = 'ascii';
    return {
      step(cp) {
        const bytes: number[] = [];
        for (;;) {
          if ((st === 'ascii' || st === 'roman') && (cp === 0x0e || cp === 0x0f || cp === 0x1b))
            return { bytes, ok: false };
          if (st === 'ascii' && cp < 0x80) {
            bytes.push(cp);
            return { bytes, ok: true };
          }
          if (
            st === 'roman' &&
            ((cp < 0x80 && cp !== 0x5c && cp !== 0x7e) || cp === 0xa5 || cp === 0x203e)
          ) {
            bytes.push(cp === 0xa5 ? 0x5c : cp === 0x203e ? 0x7e : cp);
            return { bytes, ok: true };
          }
          if (cp < 0x80) {
            bytes.push(0x1b, 0x28, 0x42);
            st = 'ascii';
            continue;
          }
          if ((cp === 0xa5 || cp === 0x203e) && st !== 'roman') {
            bytes.push(0x1b, 0x28, 0x4a);
            st = 'roman';
            continue;
          }
          let c = cp === 0x2212 ? 0xff0d : cp;
          if (c >= 0xff61 && c <= 0xff9f) c = ISO_2022_JP_KATAKANA[c - 0xff61];
          const p = back(c);
          if (p < 0) {
            if (st === 'jis') {
              bytes.push(0x1b, 0x28, 0x42);
              st = 'ascii';
              continue;
            }
            return { bytes, ok: false };
          }
          if (st !== 'jis') {
            bytes.push(0x1b, 0x24, 0x42);
            st = 'jis';
            continue;
          }
          bytes.push(Math.floor(p / 94) + 0x21, (p % 94) + 0x21);
          return { bytes, ok: true };
        }
      },
      finish() {
        if (st === 'ascii') return [];
        st = 'ascii';
        return [0x1b, 0x28, 0x42];
      },
    };
  }
  const one = (cp: number): number[] | null => {
    switch (kind) {
      case 'shift_jis': {
        if (cp <= 0x80) return [cp];
        if (cp === 0xa5) return [0x5c];
        if (cp === 0x203e) return [0x7e];
        if (cp >= 0xff61 && cp <= 0xff9f) return [cp - 0xff61 + 0xa1];
        const p = reverse('shift_jis')(cp === 0x2212 ? 0xff0d : cp);
        if (p < 0) return null;
        const lead = Math.floor(p / 188);
        const trail = p % 188;
        return [lead + (lead < 0x1f ? 0x81 : 0xc1), trail + (trail < 0x3f ? 0x40 : 0x41)];
      }
      case 'euc-jp': {
        if (cp < 0x80) return [cp];
        if (cp === 0xa5) return [0x5c];
        if (cp === 0x203e) return [0x7e];
        if (cp >= 0xff61 && cp <= 0xff9f) return [0x8e, cp - 0xff61 + 0xa1];
        const p = reverse('jis0208')(cp === 0x2212 ? 0xff0d : cp);
        if (p < 0) return null;
        return [Math.floor(p / 94) + 0xa1, (p % 94) + 0xa1];
      }
      case 'gbk':
      case 'gb18030': {
        const gbk = kind === 'gbk';
        if (cp < 0x80) return [cp];
        if (cp === 0xe5e5) return null;
        if (gbk && cp === 0x20ac) return [0x80];
        const side = GB_SIDE.get(cp);
        if (side) return [side >> 8, side & 0xff];
        const p = reverse('gb18030')(cp);
        if (p >= 0) {
          const trail = p % 190;
          return [Math.floor(p / 190) + 0x81, trail + (trail < 0x3f ? 0x40 : 0x41)];
        }
        if (gbk) return null;
        let q = gbRangesPointer(cp);
        const b1 = Math.floor(q / 12600);
        q %= 12600;
        const b2 = Math.floor(q / 1260);
        q %= 1260;
        return [b1 + 0x81, b2 + 0x30, Math.floor(q / 10) + 0x81, (q % 10) + 0x30];
      }
      case 'big5': {
        if (cp < 0x80) return [cp];
        const p = reverse('big5')(cp);
        if (p < 0) return null;
        const trail = p % 157;
        return [Math.floor(p / 157) + 0x81, trail + (trail < 0x3f ? 0x40 : 0x62)];
      }
      default: {
        if (cp < 0x80) return [cp];
        const p = reverse('euc-kr')(cp);
        if (p < 0) return null;
        return [Math.floor(p / 190) + 0x81, (p % 190) + 0x41];
      }
    }
  };
  return {
    step(cp) {
      const b = one(cp);
      return b ? { bytes: b, ok: true } : { bytes: [], ok: false };
    },
    finish: () => [],
  };
}

/** Encodes a text: the bytes, or the characters the encoding can't hold */
export function encodeCjk(kind: CjkKind, text: string): Encoded {
  const enc = cjkEncoder(kind);
  const out: number[] = [];
  const unencodable: { index: number; char: string }[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    let cp = c;
    let len = 1;
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        cp = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        len = 2;
      }
    }
    // A lone surrogate isn't a character any encoder holds
    const lone = cp >= 0xd800 && cp <= 0xdfff;
    const r = lone ? { bytes: [], ok: false } : enc.step(cp);
    for (const b of r.bytes) out.push(b);
    if (!r.ok) unencodable.push({ index: i, char: text.slice(i, i + len) });
    i += len - 1;
  }
  for (const b of enc.finish()) out.push(b);
  return unencodable.length
    ? { ok: false, unencodable }
    : { ok: true, bytes: Uint8Array.from(out) };
}

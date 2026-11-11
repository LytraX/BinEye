// The float core: known values from IEEE 754, OCP OFP8, GCC's quadmath.h and JavaScript's own
// binary64 and binary32 (`Number`, `String`, `Math.fround`); round-trip properties over seeded
// random bit patterns. No snapshots of this code's own output.
import { decodeFloat } from './decode';
import { FLOAT_FORMATS, FloatFormat, floatFormatFor, maxFiniteMagnitude, signBit } from './formats';
import { nextDown, nextUp, stepTo } from './neighbours';
import { parseFloatText } from './parse';
import { exactText, floatText, powerOfTwoText, roundedFloatText, shortestText } from './text';
import { printToFloat } from './convert';
import { validateFloatNumber } from './validate';

const { e4m3, e5m2, binary16, bfloat16, binary32, binary64, binary128, binary256 } = FLOAT_FORMATS;
const ALL: FloatFormat[] = [
  e4m3,
  e5m2,
  binary16,
  bfloat16,
  binary32,
  binary64,
  binary128,
  binary256,
];

// --- helpers ---

/** A seeded generator of random bigints (xorshift64*) */
function randomBits(seed: bigint) {
  let s = seed;
  const M = (1n << 64n) - 1n;
  const next64 = () => {
    s ^= s >> 12n;
    s ^= (s << 25n) & M;
    s ^= s >> 27n;
    return (s * 0x2545f4914f6cdd1dn) & M;
  };
  return (bits: number) => {
    let v = 0n;
    for (let i = 0; i < bits; i += 64) v = (v << 64n) | next64();
    return v & ((1n << BigInt(bits)) - 1n);
  };
}

function f64(pattern: bigint): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, pattern);
  return view.getFloat64(0);
}

function bits64(x: number): bigint {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  return view.getBigUint64(0);
}

function f32(pattern: bigint): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, Number(pattern));
  return view.getFloat32(0);
}

function bits32(x: number): bigint {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, x);
  return BigInt(view.getUint32(0));
}

function parse(text: string, format: FloatFormat): bigint {
  const r = parseFloatText(text, format);
  if (!r.ok) throw new Error(`${text}: ${r.error}`);
  return r.pattern;
}

const shown = (pattern: bigint, format: FloatFormat) => floatText(pattern, format).text;
const shortest = (pattern: bigint, format: FloatFormat) => shortestText(pattern, format).text;

/** The exact decimal of 2^e (e < 0), built with BigInt alone */
function exactPow2(e: number): string {
  const digits = (5n ** BigInt(-e)).toString().padStart(-e, '0');
  return `0.${digits}`;
}

// --- formats ---

describe('formats', () => {
  it('have the IEEE 754 and OCP field widths and biases', () => {
    const fields = ALL.map(f => [f.label, f.bits, f.exponentBits, f.mantissaBits, f.bias]);
    expect(fields).toEqual([
      ['E4M3', 8, 4, 3, 7],
      ['E5M2', 8, 5, 2, 15],
      ['binary16', 16, 5, 10, 15],
      ['bfloat16', 16, 8, 7, 127],
      ['binary32', 32, 8, 23, 127],
      ['binary64', 64, 11, 52, 1023],
      ['binary128', 128, 15, 112, 16383],
      ['binary256', 256, 19, 236, 262143],
    ]);
  });

  it('apply to their word sizes: FLOAT to 8-256 bits, BF16 to 16, E5M2 to 8', () => {
    expect([8, 16, 32, 64, 128, 256, 512].map(b => floatFormatFor('FLOAT', b)?.name)).toEqual([
      'e4m3',
      'binary16',
      'binary32',
      'binary64',
      'binary128',
      'binary256',
      undefined,
    ]);
    expect([8, 16, 32].map(b => floatFormatFor('BF16', b)?.name)).toEqual([
      undefined,
      'bfloat16',
      undefined,
    ]);
    expect([8, 16].map(b => floatFormatFor('E5M2', b)?.name)).toEqual(['e5m2', undefined]);
  });
});

// --- decode and classify ---

describe('decodeFloat', () => {
  it('classifies binary32 zeros, subnormals, normals, infinities and NaNs', () => {
    const cls = (p: number) => {
      const d = decodeFloat(BigInt(p), binary32);
      return [d.class, d.negative, d.nanKind];
    };
    expect(cls(0x00000000)).toEqual(['zero', false, undefined]);
    expect(cls(0x80000000)).toEqual(['zero', true, undefined]);
    expect(cls(0x00000001)).toEqual(['subnormal', false, undefined]);
    expect(cls(0x007fffff)).toEqual(['subnormal', false, undefined]);
    expect(cls(0x00800000)).toEqual(['normal', false, undefined]);
    expect(cls(0x7f800000)).toEqual(['infinity', false, undefined]);
    expect(cls(0xff800000)).toEqual(['infinity', true, undefined]);
    expect(cls(0x7fc00000)).toEqual(['nan', false, 'quiet']);
    expect(cls(0x7f800001)).toEqual(['nan', false, 'signaling']);
    expect(cls(0xffc00001)).toEqual(['nan', true, 'quiet']);
  });

  it('gives the fields: 0.1f is 1.6 × 2^-4', () => {
    const d = decodeFloat(0x3dcccccdn, binary32);
    expect(d.biasedExponent).toBe(123);
    expect(d.exponent).toBe(-4);
    expect(d.fraction).toBe(0x4ccccdn);
    expect(d.significand).toBe(0xcccccdn);
  });

  it('reads E4M3 (FN): no infinity, an all-ones exponent holds normals, only S.1111.111 is NaN', () => {
    expect(decodeFloat(0x78n, e4m3).class).toBe('normal'); // 256
    expect(decodeFloat(0x7en, e4m3).class).toBe('normal'); // 448
    expect(decodeFloat(0x7fn, e4m3).class).toBe('nan');
    expect(decodeFloat(0xffn, e4m3).class).toBe('nan');
    expect(decodeFloat(0x7fn, e4m3).nanKind).toBeUndefined();
  });

  it('reads E5M2 as IEEE-like: S.11111.00 is infinity, the other all-ones exponents NaN', () => {
    expect(decodeFloat(0x7cn, e5m2).class).toBe('infinity');
    expect(decodeFloat(0xfcn, e5m2).class).toBe('infinity');
    for (const p of [0x7dn, 0x7en, 0x7fn]) {
      expect(decodeFloat(p, e5m2).class).toBe('nan');
      expect(decodeFloat(p, e5m2).nanKind).toBeUndefined();
    }
  });

  it('reads binary64 the way JavaScript does, for random patterns', () => {
    const rnd = randomBits(0x9e3779b97f4a7c15n);
    for (let i = 0; i < 2000; i++) {
      const p = rnd(64);
      const x = f64(p);
      const d = decodeFloat(p, binary64);
      if (Number.isNaN(x)) {
        expect(d.class).toBe('nan');
      } else if (!Number.isFinite(x)) {
        expect(d.class).toBe('infinity');
      } else {
        // significand × 2^(exponent − 52) is the value
        expect(Number(d.significand) * 2 ** (d.exponent - 52)).toBe(Math.abs(x));
        expect(d.negative).toBe(Object.is(x, -0) || x < 0);
      }
    }
  });
});

// --- the limits of each format ---

describe('format limits', () => {
  it('binary32: FLT_MAX, FLT_MIN, the smallest subnormal and the neighbours of 1', () => {
    expect(shown(0x7f7fffffn, binary32)).toBe('3.4028235e+38');
    expect(shown(0x00800000n, binary32)).toBe('1.1754944e-38');
    expect(shown(0x00000001n, binary32)).toBe('1e-45');
    expect(shown(0x3f800000n, binary32)).toBe('1.0');
    expect(shown(0x3f800001n, binary32)).toBe('1.0000001');
    expect(shown(0x3f7fffffn, binary32)).toBe('0.99999994');
    // 2^30 shows as the whole number it is (its shortest text is 1073741800)
    expect(shortest(0x4e800000n, binary32)).toBe('1073741800.0');
    expect(floatText(0x4e800000n, binary32)).toEqual({ text: '1073741824.0', exact: true });
    // A whole number from 1e21 on shows its shortest text: FLT_MAX above
    // Each is the binary32 value JavaScript gets for that text
    for (const p of [0x7f7fffffn, 0x00800000n, 0x00000001n, 0x3f800001n, 0x3f7fffffn]) {
      expect(bits32(Math.fround(Number(shown(p, binary32))))).toBe(p);
    }
  });

  it('binary64: Number.MAX_VALUE, the smallest normal, Number.MIN_VALUE, Number.EPSILON', () => {
    expect(shown(bits64(Number.MAX_VALUE), binary64)).toBe(String(Number.MAX_VALUE));
    expect(shown(bits64(2.2250738585072014e-308), binary64)).toBe('2.2250738585072014e-308');
    expect(shown(bits64(Number.MIN_VALUE), binary64)).toBe('5e-324');
    expect(shown(bits64(1 + Number.EPSILON), binary64)).toBe('1.0000000000000002');
    expect(shown(bits64(1 - Number.EPSILON / 2), binary64)).toBe('0.9999999999999999');
  });

  it('binary16: 65504, the smallest normal 2^-14 and subnormal 2^-24, 1 and its next', () => {
    // The shortest text is 65500 (NumPy prints np.finfo(np.float16).max so: (65488, 65520) holds
    // it), but a whole number under 1e21 shows exactly
    expect(shortest(0x7bffn, binary16)).toBe('65500.0');
    expect(exactText(0x7bffn, binary16).text).toBe('65504.0');
    expect(floatText(0x7bffn, binary16)).toEqual({ text: '65504.0', exact: true });
    expect(parse('65504', binary16)).toBe(0x7bffn);
    expect(parse(String(2 ** -14), binary16)).toBe(0x0400n);
    expect(parse(String(2 ** -24), binary16)).toBe(0x0001n);
    expect(shown(0x3c00n, binary16)).toBe('1.0');
    expect(parse('1.0009765625', binary16)).toBe(0x3c01n);
    expect(shown(0x3c01n, binary16)).toBe('1.001');
  });

  it('bfloat16: the top half of a binary32, so its values are binary32 values', () => {
    const rnd = randomBits(42n);
    for (let i = 0; i < 2000; i++) {
      const p = rnd(16);
      const x = f32(p << 16n);
      const d = decodeFloat(p, bfloat16);
      if (Number.isNaN(x)) expect(d.class).toBe('nan');
      else if (!Number.isFinite(x)) expect(d.class).toBe('infinity');
      else expect(exactText(p, bfloat16).text).toBe(exactText(p << 16n, binary32).text);
    }
    expect(shown(0x3f80n, bfloat16)).toBe('1.0');
    expect(parse(String(f32(0x7f7f0000n)), bfloat16)).toBe(0x7f7fn); // the largest finite
    // 65536 = 2^16: a whole number, exact (its shortest text is 65500)
    expect(shortest(0x4780n, bfloat16)).toBe('65500.0');
    expect(floatText(0x4780n, bfloat16)).toEqual({ text: '65536.0', exact: true });
  });

  it('E4M3: 448 is the largest value, 2^-6 the smallest normal, 2^-9 the smallest subnormal', () => {
    expect(exactText(0x7en, e4m3).text).toBe('448.0');
    expect(exactText(0x78n, e4m3).text).toBe('256.0');
    expect(exactText(0x77n, e4m3).text).toBe('240.0');
    expect(exactText(0x08n, e4m3).text).toBe('0.015625');
    expect(exactText(0x01n, e4m3).text).toBe('0.001953125');
    // With 3 mantissa bits, few digits read back. 448's neighbours are 416 and (past the largest)
    // 480: [432, 464] rounds to it, and 450 is the nearest 2-digit number there
    expect(shortest(0x7en, e4m3)).toBe('450.0');
    // 256 = 2^8: 240 below, 288 above, so [248, 272]: 250 and 260, and 260 is nearer
    expect(shortest(0x78n, e4m3)).toBe('260.0');
    // Shown: whole numbers (and up to 4 significant digits) are exact
    expect(floatText(0x7en, e4m3)).toEqual({ text: '448.0', exact: true });
    expect(shown(0x78n, e4m3)).toBe('256.0');
    expect(shown(0x7bn, e4m3)).toBe('352.0');
    expect(shown(0xfcn, e4m3)).toBe('-384.0');
    expect(shown(0x3en, e4m3)).toBe('1.75');
    // 240 = 1.111 × 2^7 (odd): (232, 248) holds 240 itself
    expect(floatText(0x77n, e4m3)).toEqual({ text: '240.0', exact: true });
    // 2^-6 = 0.015625 and 2^-9 = 0.001953125 have more than 4 digits: the shortest, not exact.
    // 2^-6 ± 2^-10: 0.015 and 0.016 read back, 0.016 is nearer; 2^-9 ± 2^-10 holds 0.002
    expect(floatText(0x08n, e4m3)).toEqual({ text: '0.016', exact: false });
    expect(floatText(0x01n, e4m3)).toEqual({ text: '0.002', exact: false });
    expect(shown(0x38n, e4m3)).toBe('1.0');
    expect(shown(0x7fn, e4m3)).toBe('NaN');
    expect(maxFiniteMagnitude(e4m3)).toBe(0x7en);
  });

  it('E5M2: 57344 is the largest value, 2^-14 the smallest normal, 2^-16 the smallest subnormal', () => {
    expect(exactText(0x7bn, e5m2).text).toBe('57344.0');
    // Its neighbours are 49152 and (past it) 65536: (53248, 61440) holds 6e4, one digit. Shown:
    // a whole number, exact
    expect(shortest(0x7bn, e5m2)).toBe('60000.0');
    expect(floatText(0x7bn, e5m2)).toEqual({ text: '57344.0', exact: true });
    // 2^-16 = 0.0000152587890625 has more than 3 digits: the shortest
    expect(floatText(0x01n, e5m2)).toEqual({ text: '0.00002', exact: false });
    expect(parse('57344', e5m2)).toBe(0x7bn);
    expect(parse(String(2 ** -14), e5m2)).toBe(0x04n);
    expect(parse(String(2 ** -16), e5m2)).toBe(0x01n);
    expect(shown(0x3cn, e5m2)).toBe('1.0');
    expect(shown(0x7cn, e5m2)).toBe('Infinity');
  });

  // GCC quadmath.h: FLT128_MAX, FLT128_MIN, FLT128_DENORM_MIN, FLT128_EPSILON
  it('binary128: the limits quadmath.h gives', () => {
    const one = 0x3fffn << 112n;
    expect(parse('1', binary128)).toBe(one);
    expect(parse('1.18973149535723176508575932662800702e4932', binary128)).toBe(
      maxFiniteMagnitude(binary128)
    );
    expect(parse('3.36210314311209350626267781732175260e-4932', binary128)).toBe(1n << 112n);
    expect(parse('6.47517511943802511092443895822764655e-4966', binary128)).toBe(1n);
    // FLT128_EPSILON is 2^-112: the step from 1 to the next float
    expect(parse('1.92592994438723585305597794258492732e-34', binary128)).toBe(
      BigInt(16383 - 112) << 112n
    );
    expect(nextUp(one, binary128)).toBe(
      parse(`1.${'0'.repeat(33)}192592994438723585305597794258492732`, binary128)
    );
    expect(stepTo(one, binary128, 'up')).toEqual({ exponent2: -112 });
  });

  it('binary256: 1, its next float 1 + 2^-236, and the exponent range ±262142', () => {
    const one = 0x3ffffn << 236n;
    expect(parse('1', binary256)).toBe(one);
    expect(nextUp(one, binary256)).toBe(one + 1n);
    expect(decodeFloat(maxFiniteMagnitude(binary256), binary256).exponent).toBe(262143);
    expect(decodeFloat(1n << 236n, binary256).exponent).toBe(-262142);
    expect(shown(one, binary256)).toBe('1.0');
    expect(parse(shown(0x3fffbn << 236n, binary256), binary256)).toBe(0x3fffbn << 236n);
  });
});

// --- special values ---

describe('special values', () => {
  it('prints ±0, ±infinity and NaN', () => {
    expect(printToFloat(0x80000000n, 32, 'IEEE754')).toBe('-0.0');
    expect(printToFloat(0n, 32, 'IEEE754')).toBe('0.0');
    expect(printToFloat(0x7f800000n, 32, 'IEEE754')).toBe('Infinity');
    expect(printToFloat(0xff800000n, 32, 'IEEE754')).toBe('-Infinity');
    expect(printToFloat(0x7fc00000n, 32, 'IEEE754')).toBe('NaN');
    expect(printToFloat(0x80n, 8, 'E4M3')).toBe('-0.0');
    expect(printToFloat(0x7en, 8, 'IEEE754')).toBe('448.0'); // E4M3's 448: see format limits
  });

  it('reads inf, -inf, nan, -0 (any case), except infinity in E4M3', () => {
    expect(parse('inf', binary32)).toBe(0x7f800000n);
    expect(parse('-Infinity', binary32)).toBe(0xff800000n);
    expect(parse(' NaN ', binary32)).toBe(0x7fc00000n);
    expect(parse('-nan', binary32)).toBe(0xffc00000n);
    expect(parse('-0', binary32)).toBe(0x80000000n);
    expect(parse('-0.0e5', binary64)).toBe(1n << 63n);
    expect(parse('nan', e4m3)).toBe(0x7fn);
    expect(parse('nan', e5m2)).toBe(0x7en);
    expect(parseFloatText('inf', e4m3)).toEqual({ ok: false, error: 'no-infinity' });
    expect(parse('inf', e5m2)).toBe(0x7cn);
  });

  it('refuses what is not a number', () => {
    for (const text of [
      '',
      '-',
      '.',
      'e5',
      '1e',
      '1..2',
      '0x',
      '0xg',
      '1,5',
      'infinite',
      '--1',
      '1 2',
    ]) {
      expect(parseFloatText(text, binary32)).toEqual({ ok: false, error: 'syntax' });
    }
  });
});

// --- parsing: rounding ---

describe('parseFloatText rounding', () => {
  it('rounds 0.1 to the nearest float in every format, and says it is not exact', () => {
    expect(parseFloatText('0.1', binary32)).toEqual({
      ok: true,
      pattern: 0x3dcccccdn,
      exact: false,
    });
    expect(parse('0.1', binary64)).toBe(bits64(0.1));
    expect(parse('0.1', bfloat16)).toBe(0x3dcdn); // 0.10009765625
    expect(parse('0.1', binary16)).toBe(0x2e66n); // 0.0999755859375
    for (const f of ALL) {
      expect(parseFloatText('0.1', f)).toMatchObject({ ok: true, exact: false });
      expect(parseFloatText('0.5', f)).toMatchObject({ ok: true, exact: true });
    }
  });

  it('ties to even: 2^24 + 1 and 2^24 + 3 in binary32, 2^53 + 1 in binary64, 2049 in binary16', () => {
    expect(parse('16777217', binary32)).toBe(bits32(16777216));
    expect(parse('16777219', binary32)).toBe(bits32(16777220));
    expect(parse('9007199254740993', binary64)).toBe(bits64(9007199254740992));
    expect(parse('9007199254740995', binary64)).toBe(bits64(9007199254740996));
    expect(parse('2049', binary16)).toBe(parse('2048', binary16));
    expect(parse('2051', binary16)).toBe(parse('2052', binary16));
  });

  it('ties to even among subnormals: 2^-150 rounds to 0, 3 × 2^-150 to 2^-148', () => {
    expect(parseFloatText(exactPow2(-150), binary32)).toEqual({
      ok: true,
      pattern: 0n,
      exact: false,
    });
    const three = parse(exactPow2(-149), binary32) + 0n;
    expect(three).toBe(1n);
    // 3 × 2^-150 = 2^-149 + 2^-150: halfway between 1 and 2 units, to 2 (even)
    const x = `${(3n * 5n ** 150n).toString().padStart(150, '0')}`;
    expect(parse(`0.${x}`, binary32)).toBe(2n);
  });

  it('rounds the largest subnormal up into the smallest normal', () => {
    // Just below 2^-126: rounds to it
    expect(parse('1.1754943e-38', binary32)).toBe(0x00800000n);
    expect(parse(String(f32(0x007fffffn)), binary32)).toBe(0x007fffffn);
  });

  it('refuses a value beyond the largest finite (after rounding), and rounds tiny values to ±0', () => {
    expect(parseFloatText('3.4028236e38', binary32)).toEqual({ ok: false, error: 'overflow' });
    expect(parse('3.40282356e38', binary32)).toBe(0x7f7fffffn); // below the halfway point
    expect(parseFloatText('1e309', binary64)).toEqual({ ok: false, error: 'overflow' });
    expect(parseFloatText('1e999999999999', binary64)).toEqual({ ok: false, error: 'overflow' });
    expect(parseFloatText('65520', binary16)).toEqual({ ok: false, error: 'overflow' }); // the tie goes up
    expect(parse('65519', binary16)).toBe(0x7bffn);
    expect(parse('464', e4m3)).toBe(0x7en); // the tie between 448 and 480 goes to 448 (even)
    expect(parseFloatText('465', e4m3)).toEqual({ ok: false, error: 'overflow' });
    expect(parseFloatText('-1e-400', binary64)).toEqual({
      ok: true,
      pattern: 1n << 63n,
      exact: false,
    });
    expect(parseFloatText('1e-99999999', binary256)).toEqual({
      ok: true,
      pattern: 0n,
      exact: false,
    });
  });

  it('reads hex floats exactly', () => {
    expect(parse('0x1.8p3', binary32)).toBe(bits32(12));
    expect(parse('-0x1p-149', binary32)).toBe(0x80000001n);
    expect(parse('0x10', binary64)).toBe(bits64(16));
    expect(parse('0x.8', binary64)).toBe(bits64(0.5));
    expect(parse('0x1.fffffffffffffp1023', binary64)).toBe(bits64(Number.MAX_VALUE));
  });

  it('agrees with Number() on random decimal texts (binary64) and Math.fround (binary32)', () => {
    const rnd = randomBits(7n);
    for (let i = 0; i < 3000; i++) {
      const digits = rnd(60)
        .toString()
        .slice(0, 1 + Number(rnd(5) % 19n));
      const exp = Number(rnd(10) % 700n) - 350;
      const text = `${digits[0]}.${digits.slice(1)}e${exp}`;
      const x = Number(text);
      if (Number.isFinite(x)) expect(parse(text, binary64)).toBe(bits64(x));
      const y = Math.fround(x);
      if (Number.isFinite(y) && Math.abs(exp) < 50) expect(parse(text, binary32)).toBe(bits32(y));
    }
  });
});

// --- text out ---

describe('shortest and exact text', () => {
  it('prints binary64 as JavaScript does (String), except where the exact value is short', () => {
    const rnd = randomBits(0xdeadbeefn);
    for (let i = 0; i < 3000; i++) {
      const p = rnd(64);
      const x = f64(p);
      // With `.0` on integers
      const js = (Object.is(x, -0) ? '-0' : String(x)).replace(/^(-?\d+)$/, '$1.0');
      expect(shortest(p, binary64)).toBe(js);
      // Shown: a whole number under 1e21 exactly, else the exact value of up to 17 digits, else
      // what JavaScript prints
      const exact = exactText(p, binary64);
      const expected =
        Number.isInteger(x) && Math.abs(x) < 1e21 && !Object.is(x, -0)
          ? `${BigInt(x)}.0`
          : Number.isFinite(x) && exact.digits <= 17
            ? exact.text
            : js;
      expect(shown(p, binary64)).toBe(expected);
    }
    // 2^60: JavaScript prints 1152921504606847000
    expect(shown(bits64(2 ** 60), binary64)).toBe('1152921504606846976.0');
  });

  it('prints binary32 as a text Math.fround reads back, the shortest where it isn’t exact', () => {
    const rnd = randomBits(0x1234n);
    for (let i = 0; i < 3000; i++) {
      const p = rnd(32);
      const x = f32(p);
      if (!Number.isFinite(x) || x === 0) continue;
      const t = floatText(p, binary32);
      const s = t.text;
      expect(Math.fround(Number(s))).toBe(x);
      if (t.exact) continue;
      // No text with fewer significant digits reads back
      const n = s
        .replace(/^-|e.*$/g, '')
        .replace('.', '')
        .replace(/^0+|0+$/g, '').length;
      if (n > 1) expect(Math.fround(Number(x.toPrecision(n - 1)))).not.toBe(x);
    }
  });

  it('reads its shortest and exact texts back to the same bits, in every format', () => {
    for (const f of ALL) {
      const rnd = randomBits(BigInt(f.bits) * 977n + 1n);
      const count = f.bits === 256 ? 40 : f.bits === 128 ? 150 : 600;
      for (let i = 0; i < count; i++) {
        const p = rnd(f.bits);
        const d = decodeFloat(p, f);
        if (d.class === 'nan') continue;
        const t = floatText(p, f);
        expect(parse(t.text, f)).toBe(p);
        const exact = exactText(p, f);
        expect(parseFloatText(exact.text, f)).toEqual({ ok: true, pattern: p, exact: true });
        // `exact` says whether the text shown is the value
        expect(t.exact).toBe(t.text === exact.text);
      }
    }
  });

  it('reads back every 8-bit and every 7th 16-bit value; no shorter text does, where not exact', () => {
    for (const f of [e4m3, e5m2, binary16, bfloat16]) {
      const stride = f.bits === 8 ? 1n : 7n;
      for (let p = 0n; p < 1n << BigInt(f.bits); p += stride) {
        const d = decodeFloat(p, f);
        if (d.class === 'nan') continue;
        const t = floatText(p, f);
        const s = t.text;
        expect(parse(s, f)).toBe(p);
        if ((d.class !== 'normal' && d.class !== 'subnormal') || t.exact) continue;
        // Every text one digit shorter, rounded down and up, reads back to another float
        const exact = exactText(p, f).text.replace(/^-/, '');
        const sig = s
          .replace(/^-|e.*$/g, '')
          .replace('.', '')
          .replace(/^0+|0+$/g, '');
        if (sig.length < 2) continue;
        const v = Number(exact);
        for (const shorter of [v.toPrecision(sig.length - 1)]) {
          const r = parseFloatText(shorter, f);
          if (r.ok) expect(r.pattern & ~signBit(f)).not.toBe(p & ~signBit(f));
        }
      }
    }
  });

  it('gives the exact decimal: 0.1f is 0.100000001490116119384765625', () => {
    expect(exactText(0x3dcccccdn, binary32).text).toBe('0.100000001490116119384765625');
    expect(exactText(bits64(0.1), binary64).text).toBe(
      '0.1000000000000000055511151231257827021181583404541015625'
    );
    expect(exactText(1n, binary32).text).toBe(`1.${exactPow2(-149).replace(/^0\.0+1/, '')}e-45`);
    expect(floatText(0x3dcccccdn, binary32)).toEqual({ text: '0.1', exact: false });
    expect(floatText(0x3f000000n, binary32)).toEqual({ text: '0.5', exact: true });
  });

  it('cuts a long exact text at the digits asked for, and says so', () => {
    const r = exactText(1n, binary64, 20);
    expect(r.truncated).toBe(true);
    expect(r.digits).toBe(751);
    expect(r.text).toBe('4.9406564584124654417…e-324');
    // 0.1 in binary128 is 0x1.999…9Ap-4: m × 2^-116 with one trailing zero bit, so 115 fraction
    // digits (binary64's 0x1.99…9Ap-4 has 55). Cut, it stays positional
    const tenth = exactText(parse('0.1', binary128), binary128, 20);
    expect(tenth.text).toBe('0.10000000000000000000…');
    expect(tenth.digits).toBe(115);
  });

  it('prints the steps between floats as their format does: FLT_EPSILON, DBL_EPSILON', () => {
    expect(powerOfTwoText(-23, binary32)).toBe('1.1920929e-7');
    expect(powerOfTwoText(-52, binary64)).toBe(String(Number.EPSILON));
    expect(powerOfTwoText(-1074, binary64)).toBe('5e-324');
    expect(powerOfTwoText(-149, binary32)).toBe('1e-45');
    expect(powerOfTwoText(5, e4m3)).toBe('32');
  });

  it('rounds a text to some significant digits, ties to even, only when it is longer', () => {
    const r = (pattern: bigint, digits: number) => roundedFloatText(pattern, binary64, digits);
    // 1 + 2^-8 = 1.00390625 shows exactly (9 digits): to 8, a tie, to the even 2
    expect(r(0x3ff0100000000000n, 8)).toEqual({ text: '1.0039062', exact: false, rounded: true });
    // 1 + 3 × 2^-8 = 1.01171875: a tie, to the even 8
    expect(r(0x3ff0300000000000n, 8)).toEqual({ text: '1.0117188', exact: false, rounded: true });
    // From the exact value, not the shortest text: 0.1 is 0.1000000000000000055…
    expect(r(bits64(0.1), 8)).toEqual({ text: '0.1', exact: false, rounded: false });
    expect(r(bits64(Math.PI), 3)).toEqual({ text: '3.14', exact: false, rounded: true });
    // Rounding up to the next power of ten
    expect(r(bits64(9.9999999999), 8)).toEqual({ text: '10.0', exact: false, rounded: true });
    expect(r(bits64(-123456789), 8)).toEqual({ text: '-123456790.0', exact: false, rounded: true });
    expect(r(bits64(1.75), 8)).toEqual({ text: '1.75', exact: true, rounded: false });
    expect(r(bits64(Infinity), 8)).toEqual({ text: 'Infinity', exact: true, rounded: false });
  });
});

// --- neighbours ---

describe('nextUp, nextDown and the step', () => {
  it('steps binary32 as the bit patterns go', () => {
    expect(nextUp(0x3f800000n, binary32)).toBe(0x3f800001n);
    expect(nextDown(0x3f800000n, binary32)).toBe(0x3f7fffffn);
    expect(nextUp(0n, binary32)).toBe(1n);
    expect(nextUp(0x80000000n, binary32)).toBe(1n);
    expect(nextDown(0n, binary32)).toBe(0x80000001n);
    expect(nextUp(0x80000001n, binary32)).toBe(0x80000000n); // -0
    expect(nextUp(0x7f7fffffn, binary32)).toBe(0x7f800000n); // FLT_MAX to +infinity
    expect(nextUp(0x7f800000n, binary32)).toBe(0x7f800000n);
    expect(nextUp(0xff800000n, binary32)).toBe(0xff7fffffn); // -infinity to -FLT_MAX
    expect(nextDown(0xff7fffffn, binary32)).toBe(0xff800000n);
    expect(nextUp(0x7fc00001n, binary32)).toBe(0x7fc00001n); // NaN stays
    expect(nextDown(0xffc00000n, binary32)).toBe(0xffc00000n);
  });

  it('agrees with JavaScript neighbours in binary64', () => {
    const rnd = randomBits(99n);
    for (let i = 0; i < 1000; i++) {
      const p = rnd(64);
      const x = f64(p);
      if (!Number.isFinite(x) || x === 0) continue;
      const up = f64(nextUp(p, binary64) ?? p);
      expect(up > x).toBe(true);
      // Nothing between: the midpoint rounds to one of them
      const mid = x + (up - x) / 2;
      expect(mid === x || mid === up).toBe(true);
    }
  });

  it('has no next float past E4M3’s largest value', () => {
    expect(nextUp(0x7en, e4m3)).toBeNull();
    expect(nextDown(0xfen, e4m3)).toBeNull();
    expect(nextUp(0x7dn, e4m3)).toBe(0x7en);
    expect(stepTo(0x7en, e4m3, 'up')).toBeNull();
  });

  it('gives the step as a power of two: one ULP, half of it below a power of two', () => {
    expect(stepTo(0x3f800000n, binary32, 'up')).toEqual({ exponent2: -23 });
    expect(stepTo(0x3f800000n, binary32, 'down')).toEqual({ exponent2: -24 });
    expect(stepTo(0n, binary32, 'up')).toEqual({ exponent2: -149 });
    expect(stepTo(0x7f7fffffn, binary32, 'up')).toBe('infinity');
    expect(stepTo(0xff800000n, binary32, 'up')).toBe('infinity');
    expect(stepTo(0x7f800000n, binary32, 'up')).toBeNull();
    expect(stepTo(0x7fc00000n, binary32, 'down')).toBeNull();
    expect(stepTo(bits64(1), binary64, 'up')).toEqual({ exponent2: -52 });
  });
});

// --- the callers' API ---

describe('validateFloatNumber', () => {
  it('accepts 0.1 in a 32-bit word as the nearest float, not exact', () => {
    expect(validateFloatNumber('0.1', { bits: 32, standard: 'IEEE754' })).toEqual({
      isValid: true,
      value: '0.1',
      encoded: 0x3dcccccdn,
      exact: false,
    });
  });

  it('reads 128 and 256-bit words', () => {
    const r = validateFloatNumber('1.5', { bits: 128, standard: 'IEEE754' });
    expect(r).toMatchObject({ isValid: true, encoded: 0x3fff8n << 108n, exact: true });
    expect(validateFloatNumber('-2', { bits: 256, standard: 'IEEE754' })).toMatchObject({
      isValid: true,
      encoded: signBit(binary256) | (0x40000n << 236n),
    });
  });

  it('refuses overflow, E4M3 infinity, and bad text, with a message', () => {
    expect(validateFloatNumber('1e39', { bits: 32, standard: 'IEEE754' })).toEqual({
      isValid: false,
      error: '1e39 is beyond the largest binary32 value',
    });
    expect(validateFloatNumber('inf', { bits: 8, standard: 'E4M3' })).toEqual({
      isValid: false,
      error: 'E4M3 has no infinity',
    });
    expect(validateFloatNumber('abc', { bits: 16, standard: 'BF16' })).toMatchObject({
      isValid: false,
    });
    expect(validateFloatNumber('1', { bits: 512, standard: 'IEEE754' })).toMatchObject({
      isValid: false,
    });
  });
});

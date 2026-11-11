import { decodeFloat } from './decode';
import {
  FloatFormat,
  infinityPattern,
  magnitudeMask,
  maxFiniteMagnitude,
  signBit,
} from './formats';

/**
 * The next float up from `pattern` (towards +infinity), as IEEE 754's nextUp: zeros step to the
 * smallest subnormal, the largest finite value to +infinity, -infinity to the lowest finite
 * value; +infinity and NaNs stay. Null where there is no next float: the largest finite value of
 * a format without infinity (E4M3).
 */
export function nextUp(pattern: bigint, format: FloatFormat): bigint | null {
  const sign = signBit(format);
  const bits = pattern & (sign | magnitudeMask(format));
  const d = decodeFloat(bits, format);
  const magnitude = bits & magnitudeMask(format);

  if (d.class === 'nan') {
    return bits;
  }

  if (d.class === 'zero') {
    return 1n;
  }

  if (d.class === 'infinity') {
    return d.negative ? sign | maxFiniteMagnitude(format) : bits;
  }

  if (d.negative) {
    // Towards zero; the smallest negative subnormal steps to -0
    return sign | (magnitude - 1n);
  }

  if (magnitude === maxFiniteMagnitude(format)) {
    return infinityPattern(format);
  }

  return bits + 1n;
}

/** The next float down from `pattern` (towards -infinity): nextUp mirrored */
export function nextDown(pattern: bigint, format: FloatFormat): bigint | null {
  const sign = signBit(format);
  const up = nextUp(pattern ^ sign, format);

  return up === null ? null : up ^ sign;
}

/**
 * The distance from `pattern` to its next float in `direction`, as the power of two it is:
 * `{ exponent2 }` for 2^exponent2, `infinity` where the next float is an infinity, or null where
 * there is none (NaN, an infinity going outwards, E4M3's largest value going outwards)
 */
export function stepTo(
  pattern: bigint,
  format: FloatFormat,
  direction: 'up' | 'down'
): { exponent2: number } | 'infinity' | null {
  const bits = pattern & (signBit(format) | magnitudeMask(format));
  const next = direction === 'up' ? nextUp(bits, format) : nextDown(bits, format);
  const d = decodeFloat(bits, format);

  if (next === null || next === bits || d.class === 'nan') {
    return null;
  }

  const n = decodeFloat(next, format);

  // Into an infinity, or out of one (-infinity up to the lowest finite value)
  if (n.class === 'infinity' || d.class === 'infinity') {
    return 'infinity';
  }

  // The step between neighbours is the unit of the smaller one's exponent (zeros and subnormals
  // have the smallest normal exponent)
  return { exponent2: Math.min(d.exponent, n.exponent) - format.mantissaBits };
}

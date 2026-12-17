/**
 * A number or a bool as the page shows it (UI.md, "Numbers and bools"): its value,
 * never the bytes of its internal form (ENGINE.md, "The number value": 4 bytes of head, then the
 * value). An integer is its digits, with its kind beside it, `uint8` or `int32` (the width and
 * whether the value is stored signed); a float is binary64, written as Words writes one (the
 * shortest text that reads back to it, `20.0` for a whole one, `NaN`, `Infinity`, `-0.0`). A bool
 * is `true` or `false`. Every place a number or a bool is summarised reads it through here: the
 * strips, the input rows, a wired parameter, the Hex and Text views, a list's items and a pin.
 */
import { readNumber, type NumberValue } from '@shared/tools/bitsmixer/number-value';
import { FLOAT_FORMATS } from '@shared/utils/float/formats';
import { shortestText } from '@shared/utils/float/text';

/** A number value's text and kind */
export interface NumberShown {
  text: string;
  /** `uint8`, `int64`, `binary64` */
  kind: string | null;
}

/** The kind of a number value: `uint8` … `int1024`, or `binary64` */
export function numberKindName(n: Exclude<NumberValue, { kind: 'unknownKind' }>): string | null {
  if (n.kind === 'float') return 'binary64';
  if (!n.widthChosen) return null;
  return `${n.signed ? 'int' : 'uint'}${n.width}`;
}

/** A binary64 as Words writes it */
export function floatValueText(value: number): string {
  const bits = new DataView(new Float64Array([value]).buffer).getBigUint64(0, true);
  return shortestText(bits, FLOAT_FORMATS.binary64).text;
}

/**
 * A number value's text and kind; `unknown` for a kind this BinEye doesn't know (2, the reserved
 * decimal, or a later one); null when the bytes aren't a number value
 */
export function numberShown(b: Uint8Array): NumberShown | { unknown: number } | null {
  const n = readNumber(b);
  if (!n) return null;
  if (n.kind === 'unknownKind') return { unknown: n.code };
  return {
    text: n.kind === 'float' ? floatValueText(n.value) : n.value.toString(),
    kind: numberKindName(n),
  };
}

/** A number value's text alone; null when it isn't one, or of a kind this BinEye doesn't know */
export function numberValueShown(b: Uint8Array): string | null {
  const s = numberShown(b);
  return s && 'text' in s ? s.text : null;
}

/** A bool value (one byte, 0 or 1): `true` or `false`; null when it isn't one */
export function boolShown(b: Uint8Array): 'true' | 'false' | null {
  if (b.byteLength < 1 || b[0] > 1) return null;
  return b[0] === 1 ? 'true' : 'false';
}

/** Whether a value of this type is shown as a value, not as bytes */
export function isScalar(type: string | undefined): type is 'number' | 'bool' {
  return type === 'number' || type === 'bool';
}

/**
 * The Number input's value (UI.md "The Number input"): the number the node keeps as text
 * (an integer, written in decimal by its reading and read in every form a number constant takes,
 * or a float as JavaScript writes it shortest, which reads back to the same float) and the number value the engine gets (ENGINE.md, "The number value").
 * Pure, so it's tested.
 */
import type { NumberInputNode } from './sheet';
import { integerConstantOf } from '../../../format/bitsmixer/chain-constants';
import { adaptedInteger, INTEGER_SIGNED, INTEGER_WIDTH_CHOSEN } from '../number-value';
export { adaptedInteger, INTEGER_WIDTHS as INPUT_BITS } from '../number-value';
export type { IntegerWidth as InputBits } from '../number-value';

export type IntegerReading = Pick<NumberInputNode, 'bits' | 'signed' | 'widthChosen'>;
type NumberInputReading = IntegerReading & Pick<NumberInputNode, 'text'>;
const MAX_INTEGER_BITS = 1024;
const AUTO_MINIMUM = -(1n << BigInt(MAX_INTEGER_BITS - 1));

/**
 * The integer a text holds in any integer form a number constant takes, whatever its size (the
 * node's width and reading decide the value), or null for a float's text
 */
function integerOf(text: string): bigint | null {
  return integerConstantOf(text.trim(), 'dec')?.value ?? null;
}

/**
 * Whether the node's text is a float's: anything but an integer in a form a number constant takes
 * (decimal, `0x`, `0b`, `0o`, a sign, `+`). The node writes integers in decimal
 */
export function isFloatText(text: string): boolean {
  return integerOf(text) === null;
}

/** An integer's pattern at the node's width: the text's value, wrapped (the field keeps it in range) */
export function integerPattern(node: Pick<NumberInputNode, 'text' | 'bits'>): bigint {
  const value = integerOf(node.text);
  return value === null ? 0n : BigInt.asUintN(node.bits, value);
}

/** A chosen width interprets the pattern. Adapted text supplies the integer directly. */
export function numberInputInteger(node: NumberInputReading): bigint {
  const value = integerOf(node.text) ?? 0n;
  if (node.widthChosen)
    return node.signed ? BigInt.asIntN(node.bits, value) : BigInt.asUintN(node.bits, value);
  // Keep old text beyond the supported range editable at the global integer limit.
  return value < 0n
    ? BigInt.asIntN(MAX_INTEGER_BITS, value)
    : BigInt.asUintN(MAX_INTEGER_BITS, value);
}

/**
 * The node's number as a float's text, from the value as the node reads it (its width and
 * reading), as near as a binary64 holds it: past its range, ±Infinity
 */
export function toFloatText(node: NumberInputReading): string {
  if (isFloatText(node.text)) return node.text;
  const value = numberInputInteger(node).toString();
  return floatText(floatPattern(value));
}

/**
 * A finite number's whole part, clamped only at a chosen width. An adapted integer must fit
 * the number format's range.
 */
export function toIntegerText(node: NumberInputReading): string | null {
  if (!isFloatText(node.text)) return numberInputInteger(node).toString();
  const d = Number(node.text.trim());
  if (!Number.isFinite(d)) return null;
  const whole = BigInt(Math.trunc(d));
  if (!node.widthChosen) return whole < AUTO_MINIMUM ? null : whole.toString();
  const bits = BigInt(node.bits);
  const min = node.signed ? -(1n << (bits - 1n)) : 0n;
  const max = node.signed ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n;
  return (whole < min ? min : whole > max ? max : whole).toString();
}

/** The integer a pattern stands for, by its reading, as the node's text */
export function integerText(pattern: bigint, bits: number, signed: boolean): string {
  const v = signed ? BigInt.asIntN(bits, pattern) : BigInt.asUintN(bits, pattern);
  return v.toString();
}

/** A float's binary64 pattern */
export function floatPattern(text: string): bigint {
  const d = Number(text.trim());
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Number.isNaN(d) && text.trim() !== 'NaN' ? 0 : d, true);
  return view.getBigUint64(0, true);
}

/** A binary64 pattern as the node's text: JavaScript's shortest, which reads back */
export function floatText(pattern: bigint): string {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigUint64(0, BigInt.asUintN(64, pattern), true);
  const d = view.getFloat64(0, true);
  // Keep a whole float a float: "2" would read as an integer
  const s = String(d);
  return /^-?\d+$/.test(s) ? `${s}.0` : s;
}

function hexOf(bytes: number[]): string {
  return bytes.map(b => b.toString(16).padStart(2, '0')).join('');
}

function le(pattern: bigint, n: number): number[] {
  const out: number[] = [];
  let p = pattern;
  for (let i = 0; i < n; i++) {
    out.push(Number(p & 0xffn));
    p >>= 8n;
  }
  return out;
}

/**
 * The engine's number value, as hex: an integer at the node's width and reading (byte 1: a signed
 * value may be positive), or a binary64
 */
export function numberInputHex(node: NumberInputReading): string {
  if (isFloatText(node.text)) return hexOf([1, 1, 64, 0, ...le(floatPattern(node.text), 8)]);
  const value = numberInputInteger(node);
  const { bits, signed } = node.widthChosen ? node : adaptedInteger(value);
  const flags = (signed ? INTEGER_SIGNED : 0) | (node.widthChosen ? INTEGER_WIDTH_CHOSEN : 0);
  return hexOf([0, flags, bits & 0xff, bits >> 8, ...le(value, bits / 8)]);
}

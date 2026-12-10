/**
 * The Number input's value (UI.md "The Number input"): the number the node keeps as text
 * (an integer, written in decimal by its reading and read in every form a number constant takes,
 * or a float as JavaScript writes it shortest, which reads back to the same float) and the number value the engine gets (ENGINE.md, "The number value").
 * Pure, so it's tested.
 */
import type { NumberInputNode } from './sheet';
import { integerConstantOf } from '../../../format/bitsmixer/chain-constants';
import { INTEGER_SIGNED, INTEGER_WIDTH_CHOSEN } from '../number-value';

export type InputBits = NumberInputNode['bits'];
export const INPUT_BITS: readonly InputBits[] = [8, 16, 32, 64, 128, 256, 512, 1024];

/** The narrowest stored width for an adapted integer. */
export function adaptedInteger(value: bigint): { bits: InputBits; signed: boolean } {
  const signed = value < 0n;
  const bits =
    INPUT_BITS.find(w => (signed ? value >= -(1n << BigInt(w - 1)) : value < 1n << BigInt(w))) ??
    1024;
  return { bits, signed };
}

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

/**
 * The node's number as a float's text, from the value as the node reads it (its width and
 * reading), as near as a binary64 holds it: past its range, ±Infinity
 */
export function toFloatText(node: Pick<NumberInputNode, 'text' | 'bits' | 'signed'>): string {
  if (isFloatText(node.text)) return node.text;
  const value = integerText(integerPattern(node), node.bits, node.signed);
  return floatText(floatPattern(value));
}

/**
 * The node's number as an integer's text at its width and reading: a float's whole part, past the
 * width's range its nearest end (an infinity too), NaN 0
 */
export function toIntegerText(node: Pick<NumberInputNode, 'text' | 'bits' | 'signed'>): string {
  if (!isFloatText(node.text)) return integerText(integerPattern(node), node.bits, node.signed);
  const d = Number(node.text.trim());
  const bits = BigInt(node.bits);
  const min = node.signed ? -(1n << (bits - 1n)) : 0n;
  const max = node.signed ? (1n << (bits - 1n)) - 1n : (1n << bits) - 1n;
  if (Number.isNaN(d)) return '0';
  if (!Number.isFinite(d)) return (d > 0 ? max : min).toString();
  const whole = BigInt(Math.trunc(d));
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
export function numberInputHex(
  node: Pick<NumberInputNode, 'text' | 'bits' | 'signed' | 'widthChosen'>
): string {
  if (isFloatText(node.text)) return hexOf([1, 1, 64, 0, ...le(floatPattern(node.text), 8)]);
  const p = integerPattern(node);
  const flags = (node.signed ? INTEGER_SIGNED : 0) | (node.widthChosen ? INTEGER_WIDTH_CHOSEN : 0);
  return hexOf([0, flags, node.bits & 0xff, node.bits >> 8, ...le(p, node.bits / 8)]);
}

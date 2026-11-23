/**
 * The Number input's value (task 133, UI.md "The Number input"): the number the node keeps as text
 * (an integer in decimal by its reading, or a float as JavaScript writes it shortest, which reads
 * back to the same float) and the number value the engine gets (ENGINE.md, "The number value").
 * Pure, so it's tested.
 */
import type { NumberInputNode } from './types';

export type InputBits = NumberInputNode['bits'];
export const INPUT_BITS: readonly InputBits[] = [8, 16, 32, 64, 128, 256, 512, 1024];

/** Whether the node's text is a float's (anything but an integer in decimal) */
export function isFloatText(text: string): boolean {
  return !/^-?\d+$/.test(text.trim());
}

/** An integer's pattern at the node's width: the text's value, wrapped (the field keeps it in range) */
export function integerPattern(node: Pick<NumberInputNode, 'text' | 'bits'>): bigint {
  try {
    return BigInt.asUintN(node.bits, BigInt(node.text.trim()));
  } catch {
    return 0n;
  }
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
export function numberInputHex(node: Pick<NumberInputNode, 'text' | 'bits' | 'signed'>): string {
  if (isFloatText(node.text)) return hexOf([1, 1, 64, 0, ...le(floatPattern(node.text), 8)]);
  const p = integerPattern(node);
  return hexOf([0, node.signed ? 1 : 0, node.bits & 0xff, node.bits >> 8, ...le(p, node.bits / 8)]);
}

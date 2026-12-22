/**
 * How the Diff monitor reads each side's lines: in the encoding its detection names (UTF-8 for a
 * text).
 */
import { encodingOrDefault, type TextEncoding } from '../encodings/encodings';
import { BYTE_UNIT, lineUnitOf, type LineUnit } from './diff-answer';
import type { SideText } from './diff-read';

/** How a side's lines are read: its encoding, its code unit, whether its value may open with a BOM */
export interface SideReading {
  enc: TextEncoding;
  unit: LineUnit;
  /** A detected encoding: a BOM before the first line is skipped, as the line diff skips it */
  bom: boolean;
}

export const UTF8_READING: SideReading = {
  enc: encodingOrDefault('utf-8'),
  unit: BYTE_UNIT,
  bom: false,
};

const BOMS: Record<string, readonly number[]> = {
  'utf-8': [0xef, 0xbb, 0xbf],
  'utf-16le': [0xff, 0xfe],
  'utf-16be': [0xfe, 0xff],
  'utf-32le': [0xff, 0xfe, 0, 0],
  'utf-32be': [0, 0, 0xfe, 0xff],
};

/** The BOM's length at the start of a side's first line, in its encoding; 0: none */
export function bomLength(bytes: Uint8Array, side: SideReading): number {
  const bom = side.bom ? BOMS[side.enc.kind] : undefined;
  return bom && bom.length <= bytes.length && bom.every((b, i) => bytes[i] === b) ? bom.length : 0;
}

/** A side's reading: a text's UTF-8, or the encoding its detection names */
export function sideReading(detected: SideText | undefined): SideReading {
  if (!detected) return UTF8_READING;
  const enc = encodingOrDefault(detected.encoding || 'utf-8');
  return { enc, unit: lineUnitOf(enc.kind), bom: true };
}

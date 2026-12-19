/**
 * Pure functions on a number sheet (document v2 data): value, words, colours, resolution, signs,
 * definition rows and formats (`converters`). Each returns the sheet unchanged when nothing
 * changes. Word `(bits, index)` and colour `index` are as in BITS_SHEET.md ("Model"); a word or
 * colour outside the resolution changes nothing.
 */
import {
  createNumberSheet,
  normalizeNumberDefinitions,
  NumberDefinition,
  NumberSheetV2,
  Resolution,
} from '@shared/format/words';
import { maskInt } from '@shared/format/common/int-value';
import { ColorRGBAByteIndexBE, RGB, RGBA } from '@shared/domain/colors';
import {
  getColor32,
  getWord,
  notWord,
  putColor32,
  putColor32Part,
  putWord,
  randomBits,
  shiftWordLeft,
  shiftWordRightArithmetic,
  shiftWordRightLogical,
  wordMask,
} from '@shared/tools/words/words';

export type SignMapRecord = Record<string, boolean>;

/** The operations of a block's toolbar; shifts are by one bit */
export type WordOperation =
  | 'none'
  | 'all'
  | 'random'
  | 'bitwise-not'
  | 'shift-left'
  | 'shift-right'
  | 'shift-right-unsigned';

/** Set the value, masked to the sheet's resolution */
export function setNumberValue(sheet: NumberSheetV2, int: bigint): NumberSheetV2 {
  const masked = maskInt(int, sheet.intResolution);
  return masked === sheet.int ? sheet : { ...sheet, int: masked };
}

/** Whether word `(bits, index)` exists at `resolution` */
export function hasWord(resolution: number, bits: number, index: number): boolean {
  return Number.isInteger(index) && index >= 0 && (index + 1) * bits <= resolution;
}

/** Word `(bits, index)` of a value */
export function wordOf(int: bigint, bits: number, index: number): bigint {
  return getWord(int, bits, index);
}

/** Set word `(bits, index)` (masked to `bits`), keeping the other bits */
export function setWord(
  sheet: NumberSheetV2,
  bits: number,
  index: number,
  word: bigint
): NumberSheetV2 {
  if (!hasWord(sheet.intResolution, bits, index)) {
    return sheet;
  }
  return setNumberValue(sheet, putWord(sheet.int, bits, index, word));
}

/** Toggle bit `bit` (0 = least significant) of word `(bits, index)` */
export function toggleBit(
  sheet: NumberSheetV2,
  bits: number,
  index: number,
  bit: number
): NumberSheetV2 {
  if (bit < 0 || bit >= bits) {
    return sheet;
  }
  return setWord(sheet, bits, index, wordOf(sheet.int, bits, index) ^ (1n << BigInt(bit)));
}

/** The key of word `(bits, index)` in `signMap` */
export function signKey(bits: number, index: number): string {
  return `${index}:${bits}`;
}

/** Whether word `(bits, index)` is signed (default unsigned) */
export function isSigned(sheet: NumberSheetV2, bits: number, index: number): boolean {
  return sheet.signMap[signKey(bits, index)] ?? false;
}

/**
 * Apply a toolbar operation to word `(bits, index)`. `>>` fills with the top bit when the word is
 * signed and with 0 when it is unsigned; `>>>` always fills with 0. `random` takes its bits from
 * `random` (uniform by default).
 */
export function applyWordOperation(
  sheet: NumberSheetV2,
  bits: number,
  index: number,
  operation: WordOperation,
  random: (bits: number) => bigint = randomBits
): NumberSheetV2 {
  if (!hasWord(sheet.intResolution, bits, index)) {
    return sheet;
  }
  const word = wordOf(sheet.int, bits, index);
  const next = (() => {
    switch (operation) {
      case 'none':
        return 0n;
      case 'all':
        return wordMask(bits);
      case 'random':
        return random(bits);
      case 'bitwise-not':
        return notWord(word, bits);
      case 'shift-left':
        return shiftWordLeft(word, bits);
      case 'shift-right':
        return isSigned(sheet, bits, index)
          ? shiftWordRightArithmetic(word, bits)
          : shiftWordRightLogical(word);
      case 'shift-right-unsigned':
        return shiftWordRightLogical(word);
    }
  })();
  return setWord(sheet, bits, index, next);
}

/** Colour `index` of a value as a 32-bit number (R in bits 0–7, A in 24–31) */
export function colorOf(int: bigint, index: number): number {
  return getColor32(int, index);
}

/** Set one byte (R, G, B or A) of colour `index` */
export function setColorPart(
  sheet: NumberSheetV2,
  index: number,
  part: ColorRGBAByteIndexBE,
  byte: number
): NumberSheetV2 {
  if (!hasWord(sheet.intResolution, 32, index)) {
    return sheet;
  }
  return setNumberValue(sheet, putColor32Part(sheet.int, index, part, byte));
}

/** Set colour `index` to `rgba`; without `withAlpha` its alpha byte is kept */
export function setColor(
  sheet: NumberSheetV2,
  index: number,
  rgba: RGB | RGBA,
  withAlpha: boolean
): NumberSheetV2 {
  if (!hasWord(sheet.intResolution, 32, index)) {
    return sheet;
  }
  return setNumberValue(sheet, putColor32(sheet.int, index, rgba, withAlpha));
}

/** Toggle the sign of word `(bits, index)`. The entry stays in `signMap` (`false` when unsigned). */
export function toggleSign(sheet: NumberSheetV2, bits: number, index: number): NumberSheetV2 {
  if (!hasWord(sheet.intResolution, bits, index)) {
    return sheet;
  }
  const key = signKey(bits, index);
  return { ...sheet, signMap: { ...sheet.signMap, [key]: !sheet.signMap[key] } };
}

/** Whether a `signMap` key names a word of `resolution`: `"<index>:<bits>"`, bits a power of 2 ≥ 8 */
function isWordKey(key: string, resolution: number): boolean {
  const match = /^(0|[1-9]\d*):([1-9]\d*)$/.exec(key);
  if (!match) {
    return false;
  }
  const index = Number(match[1]);
  const bits = Number(match[2]);
  return bits >= 8 && (bits & (bits - 1)) === 0 && hasWord(resolution, bits, index);
}

/** The sign map without the entries of words that don't exist at `resolution` */
function signsAt(signMap: SignMapRecord, resolution: number): SignMapRecord {
  const keys = Object.keys(signMap);
  const kept = keys.filter(key => isWordKey(key, resolution));
  return kept.length === keys.length
    ? signMap
    : Object.fromEntries(kept.map(key => [key, signMap[key]]));
}

/**
 * `target` (at `resolution`) with its low `width` bits replaced by `value`'s; the other bits are
 * kept. A `width` at or above the resolution replaces the whole value (masked to it).
 */
export function mergeLowBits(
  target: bigint,
  resolution: number,
  value: bigint,
  width: number
): bigint {
  const bits = Math.min(width, resolution);
  const low = (1n << BigInt(bits)) - 1n;
  return maskInt((target & ~low) | (value & low), resolution);
}

/**
 * Change the resolution: the value is masked to it, the definition rows follow it, and the signs
 * of words that no longer exist are dropped (growing again doesn't bring them back)
 */
export function setNumberResolution(sheet: NumberSheetV2, resolution: Resolution): NumberSheetV2 {
  if (resolution === sheet.intResolution) {
    return sheet;
  }
  return {
    ...sheet,
    int: maskInt(sheet.int, resolution),
    intResolution: resolution,
    signMap: signsAt(sheet.signMap, resolution),
    numberDefinitions: normalizeNumberDefinitions(resolution, sheet.numberDefinitions),
  };
}

export function sameSigns(a: SignMapRecord, b: SignMapRecord): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

export function setNumberSigns(sheet: NumberSheetV2, signMap: SignMapRecord): NumberSheetV2 {
  return sameSigns(sheet.signMap, signMap) ? sheet : { ...sheet, signMap: { ...signMap } };
}

function sameDefinitions(a: readonly NumberDefinition[], b: readonly NumberDefinition[]): boolean {
  return (
    a.length === b.length &&
    a.every((d, i) => d.type === b[i].type && d.bits === b[i].bits && d.visible === b[i].visible)
  );
}

const EMPTY_NUMBER_SHEET = createNumberSheet('', '');

/**
 * A nonzero value, custom number settings or what a later build wrote would be lost on close
 */
export function numberSheetHasContent(sheet: NumberSheetV2): boolean {
  return (
    sheet.int !== EMPTY_NUMBER_SHEET.int ||
    sheet.intResolution !== EMPTY_NUMBER_SHEET.intResolution ||
    Object.values(sheet.signMap).some(Boolean) ||
    sheet.converters !== undefined ||
    sheet.extra !== undefined ||
    !sameDefinitions(sheet.numberDefinitions, EMPTY_NUMBER_SHEET.numberDefinitions)
  );
}

/** Set the definition rows, normalized to the sheet's resolution */
export function setNumberDefinitions(
  sheet: NumberSheetV2,
  definitions: readonly NumberDefinition[]
): NumberSheetV2 {
  const normalized = normalizeNumberDefinitions(sheet.intResolution, definitions);
  return sameDefinitions(sheet.numberDefinitions, normalized)
    ? sheet
    : { ...sheet, numberDefinitions: normalized };
}

/** Show or hide one definition row. The row of the sheet's own resolution is always shown. */
export function setNumberDefinitionVisible(
  sheet: NumberSheetV2,
  type: NumberDefinition['type'],
  bits: number,
  visible: boolean
): NumberSheetV2 {
  if (type === 'integer' && bits === sheet.intResolution) {
    return sheet;
  }
  return setNumberDefinitions(
    sheet,
    sheet.numberDefinitions.map(d => (d.type === type && d.bits === bits ? { ...d, visible } : d))
  );
}

/** Set the formats (`converters`); `undefined` removes them (the default formats apply) */
export function setNumberFormats(
  sheet: NumberSheetV2,
  converters: readonly string[] | undefined
): NumberSheetV2 {
  const current = sheet.converters;
  if (
    current === converters ||
    (current &&
      converters &&
      current.length === converters.length &&
      current.every((c, i) => c === converters[i]))
  ) {
    return sheet;
  }
  const { converters: _previous, ...rest } = sheet;
  return converters ? { ...rest, converters: [...converters] } : rest;
}

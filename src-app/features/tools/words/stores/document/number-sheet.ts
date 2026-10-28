/**
 * Pure functions on a number sheet (document v2 data): value, resolution, signs, definition rows
 * and formats (`converters`). Each returns the sheet unchanged when nothing changes.
 */
import {
  maskInt,
  normalizeNumberDefinitions,
  NumberDefinition,
  NumberSheetV2,
  Resolution,
} from '@shared/format/document';

export type SignMapRecord = Record<string, boolean>;

/** Set the value, masked to the sheet's resolution */
export function setNumberValue(sheet: NumberSheetV2, int: bigint): NumberSheetV2 {
  const masked = maskInt(int, sheet.intResolution);
  return masked === sheet.int ? sheet : { ...sheet, int: masked };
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

/** Change the resolution: the value is masked to it, and the definition rows follow it */
export function setNumberResolution(sheet: NumberSheetV2, resolution: Resolution): NumberSheetV2 {
  if (resolution === sheet.intResolution) {
    return sheet;
  }
  return {
    ...sheet,
    int: maskInt(sheet.int, resolution),
    intResolution: resolution,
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

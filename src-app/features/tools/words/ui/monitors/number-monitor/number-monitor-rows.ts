import { BitIntResolution, BlockType } from '@shared/domain/blocks';
import type { FloatFormatName } from '@shared/utils/float/formats';
import { expandConverterOption } from '@utils/integer/convert';
import {
  compactNumberLabels,
  compactNumberState,
  compactNumberText,
} from '@ui/controls/compact-number/shared/compact-number';

/** One row of a Number monitor: a compact number view of the input value */
export interface NumberMonitorRow {
  key: string;
  type: BlockType;
  base: number;
  signed: boolean;
  showBits: boolean;
  showBase: boolean;
  showSign: boolean;
  /** The decimal row, whose sign the user toggles */
  decimal: boolean;
}

/** The rows a Number monitor shows: the decimal value, then each format it can show, in order */
export function numberMonitorRows(
  converters: readonly string[],
  signed: boolean
): NumberMonitorRow[] {
  const rows: NumberMonitorRow[] = [
    {
      key: 'decimal',
      type: 'integer',
      base: 10,
      signed,
      showBits: true,
      showBase: false,
      showSign: true,
      decimal: true,
    },
  ];

  for (const converter of converters) {
    const opts = expandConverterOption(converter);
    // The bits sheet's other float formats (BF16, E5M2) aren't shown here
    if (!opts || opts.alphabet.name === 'custom' || opts.float) continue;

    rows.push({
      key: converter,
      type: opts.type,
      base: opts.alphabet.base,
      signed: false,
      showBits: false,
      showBase: true,
      showSign: false,
      decimal: false,
    });
  }

  return rows;
}

/**
 * A row's label and value text, as its compact number view shows them; a FLOAT row reads the
 * value's float format tag when it has one
 */
export function numberMonitorRowText(
  row: NumberMonitorRow,
  intValue: bigint,
  bits: BitIntResolution,
  floatFormat?: FloatFormatName
): { label: string; value: string } {
  const state = compactNumberState({ ...row, intValue, bits });
  const tag = row.type === 'float' ? floatFormat : undefined;
  const labels = compactNumberLabels({ ...row, ...state, floatFormat: tag });
  return {
    label: [labels.bits, labels.base, labels.sign].filter(Boolean).join(' '),
    value: compactNumberText({ ...row, intValue, ...state, floatFormat: tag }),
  };
}

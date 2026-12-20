/**
 * What a bits sheet offers: the operations of an integer's toolbar, the formats under it and the
 * rows below. One list for the toolbar and the documentation's page
 * (`tools.words.bitsSheet` has the operations' names, docs-words.ts the rest).
 */
import type { TranslationKey } from '@i18n';
import type { BlockType } from '@shared/domain/blocks';
import type { WordOperation } from '@shared/tools/words/edit/number-sheet';
import { FLOAT_VARIANTS } from '@shared/utils/float/formats';
import { BASE_FORMATS } from '@shared/utils/integer/convert';

/** One float down or up, in the first float format the integer shows */
export type FloatStep = 'float-down' | 'float-up';
export type BitsSheetOperation = WordOperation | FloatStep;

/** An integer's operations, as its toolbar has them from the left */
const WORD_OPERATIONS = [
  'none',
  'all',
  'random',
  'bitwise-not',
  'shift-left',
  'shift-right',
  'shift-right-unsigned',
] as const satisfies readonly WordOperation[];

export const BITS_SHEET_OPERATIONS: readonly BitsSheetOperation[] = [
  ...WORD_OPERATIONS,
  'float-down',
  'float-up',
];

/** The formats, each with the names the Formats picker and a document have for it */
export const BITS_SHEET_FORMATS = [
  { id: 'bases', options: BASE_FORMATS },
  ...FLOAT_VARIANTS.map(id => ({ id, options: [id] })),
] as const;

/** What a row below the number can be cut into */
export const BITS_SHEET_ROWS = ['integer', 'color32'] as const satisfies readonly BlockType[];

export function operationNameKey(operation: BitsSheetOperation): TranslationKey {
  return `tools.words.bitsSheet.operations.${operation}.name`;
}

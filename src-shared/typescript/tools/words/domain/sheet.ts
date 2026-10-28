/*
 * Sheet ids and types. The sheets themselves are document v2 data (@shared/format/document), as
 * the document store holds them (src-app/features/tools/words/stores/document-store.ts).
 */

export type SheetId = string;
export type SheetTypeNumber = 'number';
export type SheetTypeCalculator = 'calculator';
export const SheetTypes = {
  Number: 'number',
  Calculator: 'calculator',
} as const;

export type SheetType = (typeof SheetTypes)[keyof typeof SheetTypes];

export interface Point {
  x: number;
  y: number;
}

import { BitIntResolution, NumberDefinition } from './blocks';
import type { Edge } from '@shared/format/document';
import { CalculatorNode } from './nodes';

/*
 * Sheet types used by the sheet classes and stores. Documents are read and written by the
 * document codec (@shared/format/document); the store classes are converted to and from its v2
 * data by src-app/domain/fs/document-adapter.ts.
 */

export type SheetId = string;
export type SheetTypeNumber = 'number';
export type SheetTypeCalculator = 'calculator';
export const SheetTypes = {
  Number: 'number',
  Calculator: 'calculator',
} as const;

export type SheetType = (typeof SheetTypes)[keyof typeof SheetTypes];

export interface SheetDocumentRecord {
  id: string;
  type: SheetType;
  displayName: string;
}

export interface BitsSheetDocumentRecord extends SheetDocumentRecord {
  type: SheetTypeNumber;
  int: bigint;
  intResolution: BitIntResolution;
  signMap: Map<string, boolean>;
  numberDefinitions: NumberDefinition[];
  converters?: string[];
}

export interface Point {
  x: number;
  y: number;
}

export interface CalculatorSheetDocumentRecord extends SheetDocumentRecord {
  type: SheetTypeCalculator;
  zoom: number;
  pan: Point;
  nodes: CalculatorNode[];
  edges: Edge[];
}

import {
  CalculatorSheetDocumentRecord,
  Point,
  SheetTypeCalculator,
  SheetTypes,
} from '@shared/tools/words/domain/sheet';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { Edge } from '@shared/format/document';
import { SheetBase } from './sheetbase';

export class CalculatorSheet extends SheetBase implements CalculatorSheetDocumentRecord {
  declare type: SheetTypeCalculator;
  zoom: number;
  pan: Point;
  nodes: CalculatorNode[];
  edges: Edge[];

  constructor(
    id: string,
    displayName: string,
    zoom?: number,
    pan?: Point,
    nodes?: CalculatorNode[],
    edges?: Edge[]
  ) {
    super(id, displayName, SheetTypes.Calculator);
    this.zoom = zoom ?? 1;
    this.pan = pan ?? { x: 0, y: 0 };
    this.nodes = nodes ?? [];
    this.edges = edges ?? [];
  }

  static dataNeedsStoring(data: Partial<CalculatorSheetDocumentRecord>): boolean {
    return (
      data.id !== undefined ||
      data.displayName !== undefined ||
      data.zoom !== undefined ||
      data.pan !== undefined ||
      data.nodes !== undefined ||
      data.edges !== undefined
    );
  }
}

import superjson from 'superjson';
import {
  CalculatorSheetDocumentRecord,
  PanPosition,
  SheetTypeCalculator,
  SheetTypes,
} from '@shared/tools/words/domain/sheet';
import { CalculatorNode, CalculatorConnection } from '@shared/tools/words/domain/blocks';
import { SheetBase } from './sheetbase';

export interface CalculatorSheetRecord extends CalculatorSheetDocumentRecord {
  connections: CalculatorConnection[];
}

export class CalculatorSheet extends SheetBase implements CalculatorSheetRecord {
  id: string;
  displayName: string;
  type: SheetTypeCalculator;
  zoom: number;
  pan: PanPosition;
  nodes: CalculatorNode[];
  connections: CalculatorConnection[];

  constructor(
    id: string,
    displayName: string,
    zoom?: number,
    pan?: PanPosition,
    nodes?: CalculatorNode[]
  ) {
    super(id, displayName, SheetTypes.Calculator);
    this.zoom = zoom ?? 1;
    this.pan = pan ?? { x: 0, y: 0 };
    this.nodes = nodes ?? [];
  }

  toJSON(): string {
    return superjson.stringify({
      id: this.id,
      displayName: this.displayName,
      type: this.type,
      zoom: this.zoom,
      pan: this.pan,
      nodes: this.nodes,
    });
  }

  static fromJSON(json: string): CalculatorSheet {
    const data = superjson.parse<{
      id: string;
      displayName: string;
      type: SheetTypeCalculator;
      zoom: number;
      pan: PanPosition;
      nodes: CalculatorNode[];
    }>(json);

    if (
      typeof data.id !== 'string' ||
      typeof data.displayName !== 'string' ||
      typeof data.zoom !== 'number' ||
      typeof data.pan !== 'object' ||
      data.pan === null ||
      typeof data.pan.x !== 'number' ||
      typeof data.pan.y !== 'number' ||
      !Array.isArray(data.nodes)
    ) {
      throw new Error('Invalid JSON format for CalculatorSheet');
    }

    return new CalculatorSheet(data.id, data.displayName, data.zoom, data.pan, data.nodes);
  }

  static dataNeedsStoring(data: Partial<CalculatorSheetRecord>): boolean {
    return (
      data.id !== undefined ||
      data.displayName !== undefined ||
      data.zoom !== undefined ||
      data.pan !== undefined ||
      data.nodes !== undefined
    );
  }
}

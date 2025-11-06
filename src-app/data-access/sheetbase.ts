import { SheetDocumentRecord, SheetId, SheetType } from '@shared/tools/words/domain/sheet';
import { CalculatorSheet } from './calculatorsheet';
import { BitsSheet } from './bitssheet';

export class SheetBase implements SheetDocumentRecord {
  id: string;
  displayName: string;
  type: SheetType;

  constructor(id: SheetId, displayName: string, type: SheetType) {
    this.id = id;
    this.displayName = displayName;
    this.type = type;
  }

  isNumberSheet(): this is BitsSheet {
    return this.type === 'number';
  }

  isCalculatorSheet(): this is CalculatorSheet {
    return this.type === 'calculator';
  }
}

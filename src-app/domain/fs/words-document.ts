import cloneDeep from 'lodash.clonedeep';
import { BinEyeTool, BinEyeTools } from '@shared/domain/tools';
import {
  BitsSheetDocumentData,
  BitsSheetDocumentRecord,
  CalculatorSheetDocumentData,
  CalculatorSheetDocumentRecord,
  isWordsDocumentData,
  SheetTypes,
  WordsDocumentData,
} from '@shared/tools/words/domain/sheet';

export const WordsDocumentVersion = 1;

export class WordsDocument implements WordsDocumentData {
  public tool: BinEyeTool;

  constructor(
    public version: number = WordsDocumentVersion,
    tool: string = BinEyeTools.Words,
    public sheets: (BitsSheetDocumentData | CalculatorSheetDocumentData)[] = []
  ) {
    if (tool !== BinEyeTools.Words) {
      throw new Error(`Invalid tool for WordsDocument: ${tool}`);
    }

    this.tool = tool;
  }

  addSheet(sheet: BitsSheetDocumentRecord | CalculatorSheetDocumentRecord): void {
    if (sheet.type === SheetTypes.Number) {
      this.sheets.push({
        id: sheet.id,
        displayName: sheet.displayName,
        type: sheet.type,
        int: `0x${sheet.int.toString(16)}`,
        intResolution: sheet.intResolution,
        signMap: Object.fromEntries(sheet.signMap),
        numberDefinitions: cloneDeep(sheet.numberDefinitions),
        converters: Array.isArray(sheet.converters) ? cloneDeep(sheet.converters) : undefined,
      });
    } else if (sheet.type === SheetTypes.Calculator) {
      this.sheets.push({
        id: sheet.id,
        displayName: sheet.displayName,
        type: sheet.type,
        zoom: sheet.zoom,
        pan: sheet.pan,
        nodes: cloneDeep(sheet.nodes),
      });
    } else {
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-expect-error
      throw new Error(`Unsupported sheet type: ${sheet?.type}`);
    }
  }

  addSheets(sheets: (BitsSheetDocumentRecord | CalculatorSheetDocumentRecord)[]): void {
    sheets.forEach(sheet => this.addSheet(sheet));
  }

  toData(): WordsDocumentData {
    return {
      tool: this.tool,
      version: this.version,
      sheets: this.sheets,
    };
  }

  toFileData(): string {
    return JSON.stringify(this.toData(), null, 2);
  }

  static fromData(data: WordsDocumentData): WordsDocument {
    return new WordsDocument(data.version, data.tool, data.sheets);
  }

  static fromFileData(fileData: string): WordsDocument {
    let data: Record<string, unknown>;

    try {
      data = JSON.parse(fileData);
    } catch {
      throw new Error('Failed to parse Words document data');
    }

    if (!isWordsDocumentData(data)) {
      throw new Error('Invalid Words document data structure');
    }

    return WordsDocument.fromData(data);
  }
}

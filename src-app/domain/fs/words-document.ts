import cloneDeep from 'lodash.clonedeep';
import { BinEyeTool, BinEyeTools } from '@shared/domain/tools';
import {
  BitsSheetDocumentData,
  BitsSheetDocumentRecord,
  isWordsDocumentData,
  WordsDocumentData,
} from '@shared/tools/words/domain/sheet';

export const WordsDocumentVersion = 1;

export class WordsDocument implements WordsDocumentData {
  public tool: BinEyeTool;

  constructor(
    public version: number = WordsDocumentVersion,
    tool: string = BinEyeTools.Words,
    public sheets: BitsSheetDocumentData[] = []
  ) {
    if (tool !== BinEyeTools.Words) {
      throw new Error(`Invalid tool for WordsDocument: ${tool}`);
    }

    this.tool = tool;
  }

  addSheet(sheet: BitsSheetDocumentRecord): void {
    this.sheets.push({
      id: sheet.id,
      displayName: sheet.displayName,
      int: `0x${sheet.int.toString(16)}`,
      intResolution: sheet.intResolution,
      signMap: Object.fromEntries(sheet.signMap),
      numberDefinitions: cloneDeep(sheet.numberDefinitions),
      converters: Array.isArray(sheet.converters) ? cloneDeep(sheet.converters) : undefined,
    });
  }

  addSheets(sheets: BitsSheetDocumentRecord[]): void {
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

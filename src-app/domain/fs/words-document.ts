import cloneDeep from 'lodash.clonedeep';
import { BinEyeTool, BinEyeTools } from '@shared/domain/tools';
import { CalculatorNode, CalculatorNodeTypes } from '@shared/tools/words/domain/nodes';
import {
  BitsSheetDocumentFileData,
  BitsSheetDocumentRecord,
  CalculatorNodeFileData,
  CalculatorSheetDocumentFileData,
  CalculatorSheetDocumentRecord,
  isWordsDocumentFileData,
  SheetTypes,
  WordsDocumentFileData,
} from '@shared/tools/words/domain/sheet';

export const WordsDocumentVersion = 1;

/**
 * Plain JSON shape of a calculator node. Number node data holds BitInt/SignMap instances, whose
 * own toJSON() produce nested JSON strings the document schema doesn't accept.
 */
function toNodeFileData(node: CalculatorNode): CalculatorNodeFileData {
  if (node.type === CalculatorNodeTypes.Number && node.data) {
    const { int, signMap } = node.data;
    return {
      ...cloneDeep(node),
      data: {
        int: { value: int.getValue().toString(), resolution: int.getResolution() },
        signMap: Object.fromEntries(signMap.getMap()),
      },
    };
  }

  return cloneDeep(node) as CalculatorNodeFileData;
}

/** A Words document in its file (JSON) shape */
export class WordsDocument implements WordsDocumentFileData {
  public tool: BinEyeTool;

  constructor(
    public version: number = WordsDocumentVersion,
    tool: string = BinEyeTools.Words,
    public sheets: (BitsSheetDocumentFileData | CalculatorSheetDocumentFileData)[] = []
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
        nodes: sheet.nodes.map(toNodeFileData),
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

  toData(): WordsDocumentFileData {
    return {
      tool: this.tool,
      version: this.version,
      sheets: this.sheets,
    };
  }

  toFileData(): string {
    return JSON.stringify(this.toData(), null, 2);
  }

  static fromData(data: WordsDocumentFileData): WordsDocument {
    return new WordsDocument(data.version, data.tool, data.sheets);
  }

  static fromFileData(fileData: string): WordsDocument {
    let data: Record<string, unknown>;

    try {
      data = JSON.parse(fileData);
    } catch {
      throw new Error('Failed to parse Words document data');
    }

    if (!isWordsDocumentFileData(data)) {
      throw new Error('Invalid Words document data structure');
    }

    return WordsDocument.fromData(data);
  }
}

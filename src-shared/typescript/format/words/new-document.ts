/**
 * New documents: what the app's New makes, and what the VS Code extension writes into a new
 * untitled document (`serializeDocument(createEmptyDocument())`).
 */
import { nanoid } from 'nanoid';
import {
  DocumentV2,
  DOCUMENT_V2_VERSION,
  normalizeNumberDefinitions,
  NumberSheetV2,
} from './schema';

/** The name of the first number sheet of a document ("Number A") */
export const FIRST_NUMBER_SHEET_NAME = 'Number A';

/** A number sheet with the value 0 at 64 bits and the default rows */
export function createNumberSheet(id: string, displayName: string): NumberSheetV2 {
  return {
    id,
    displayName,
    type: 'number',
    int: 0n,
    intResolution: 64,
    signMap: {},
    numberDefinitions: normalizeNumberDefinitions(64, []),
  };
}

/** A new document: one number sheet, "Number A", as the app's New makes it */
export function createEmptyDocument(sheetId: string = nanoid()): DocumentV2 {
  return {
    tool: 'words',
    version: DOCUMENT_V2_VERSION,
    sheets: [createNumberSheet(sheetId, FIRST_NUMBER_SHEET_NAME)],
  };
}

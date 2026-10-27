/**
 * Test-only helpers for the format golden tests (sheets-store.*.test.ts,
 * domain/fs/words-document.test.ts): plain, structurally comparable views of sheets and of the
 * domain stores. Duck-typed, so they also work on instances from an isolated module registry.
 * Not imported by the app.
 */
import { tryLoadDocumentData } from '@shared/domain/fs/document-loader';
import { DocumentV2 } from '@shared/format/document';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { readFixture } from '@shared/format/test-utils';
import { WordsSheet } from '@data-access/types';
import type { useBitsStore } from './bits-store';
import type { useCalculatorStore } from './calculator-store';
import type { useSheetsStore } from './sheets-store';

/** Number node data as plain values ({value: bigint, resolution}, signMap as a record) */
export function plainNode(node: CalculatorNode): unknown {
  if (node.type === 'number' && node.data) {
    return {
      ...node,
      data: {
        int: { value: node.data.int.getValue(), resolution: node.data.int.getResolution() },
        signMap: Object.fromEntries(node.data.signMap.getMap()),
      },
    };
  }
  return { ...node };
}

/** The fields a document stores, for either sheet type */
export function documentSheet(sheet: WordsSheet): unknown {
  if (sheet.type === 'number') {
    return {
      type: sheet.type,
      id: sheet.id,
      displayName: sheet.displayName,
      int: sheet.int,
      intResolution: sheet.intResolution,
      signMap: Object.fromEntries(sheet.signMap),
      numberDefinitions: sheet.numberDefinitions.map(d => ({ ...d })),
      converters: sheet.converters,
    };
  }
  return {
    type: sheet.type,
    id: sheet.id,
    displayName: sheet.displayName,
    zoom: sheet.zoom,
    pan: { ...sheet.pan },
    nodes: sheet.nodes.map(plainNode),
    edges: sheet.edges,
  };
}

/** Everything a session stores for a sheet: the document fields plus the view state */
export function sessionSheet(sheet: WordsSheet): unknown {
  if (sheet.type === 'number') {
    return {
      ...(documentSheet(sheet) as object),
      focusedBlock: sheet.focusedBlock,
      scrollMap: {
        blocks: Object.fromEntries(sheet.scrollMap.blocks.getMap()),
        vertical: sheet.scrollMap.vertical,
      },
      flagOptions: sheet.flagOptions,
    };
  }
  return documentSheet(sheet);
}

type SheetsStore = typeof useSheetsStore;

export function sheetsState(store: SheetsStore, view: (sheet: WordsSheet) => unknown) {
  const { sheets, activeSheetKey, documentFile, isUnsaved } = store.getState();
  return {
    sheets: Array.from(sheets.values()).map(view),
    activeSheetKey,
    documentFile,
    isUnsaved,
  };
}

export function bitsState(store: typeof useBitsStore) {
  const s = store.getState();
  return {
    sheetId: s.sheetId,
    int: { value: s.int.getValue(), resolution: s.int.getResolution() },
    intResolution: s.intResolution,
    focusedBlock: s.focusedBlock,
    signMap: Object.fromEntries(s.signMap.getMap()),
    numberDefinitions: s.numberDefinitions.definitions.map(d => ({ ...d })),
    converters: s.converters,
    flagOptions: s.flagOptions,
    scrollVertical: s.scrollMap.vertical,
  };
}

export function calculatorState(store: typeof useCalculatorStore) {
  const s = store.getState();
  return {
    sheetId: s.sheetId,
    zoom: s.zoom,
    pan: s.pan,
    nodes: s.nodes.map(plainNode),
    edges: s.edges,
    bitsSheetReferences: Object.fromEntries(
      Array.from(s.bitsSheetReferences.entries()).map(([id, ref]) => [
        id,
        {
          id: ref.id,
          displayName: ref.displayName,
          int: { value: ref.int.getValue(), resolution: ref.int.getResolution() },
          signMap: Object.fromEntries(ref.signMap.getMap()),
        },
      ])
    ),
  };
}

/** Parse a document (file text) the way Open does; throws when it doesn't load */
export function parseDocument(text: string): DocumentV2 {
  const result = tryLoadDocumentData({ data: text, showErrorSnack: false });
  if (!result.success) {
    throw new Error(`document did not load: ${String(result.error)}`);
  }
  return result.data;
}

export function parseFixture(name: string): DocumentV2 {
  return parseDocument(readFixture(name));
}

/** Number-only document fixtures that load */
export const NUMBER_DOCUMENT_FIXTURES = [
  '1.5.4/document.words.bineye',
  'extension-template/document.words.bineye',
  'edge-cases/empty-sheets.words.bineye',
  'edge-cases/int-number.words.bineye',
  'edge-cases/int-decimal-string.words.bineye',
  'edge-cases/int-zero-hex.words.bineye',
  'edge-cases/int-negative.words.bineye',
  'edge-cases/int-wider-than-resolution.words.bineye',
  'edge-cases/missing-signmap-converters.words.bineye',
  'edge-cases/number-definitions-missing-rows.words.bineye',
  'edge-cases/resolution-1024.words.bineye',
  'edge-cases/converters-unknown.words.bineye',
];

/** Document fixtures with a calculator sheet that load */
export const CALCULATOR_DOCUMENT_FIXTURES = [
  'feature-calculator/document.words.bineye',
  'edge-cases/unknown-node-type.words.bineye',
  'edge-cases/v2-unknown-node-type.words.bineye',
];

/** The expected v2 fixture (`__fixtures__/v2/…`) of a fixture */
export function v2FixtureName(name: string): string {
  return `v2/${name}`;
}

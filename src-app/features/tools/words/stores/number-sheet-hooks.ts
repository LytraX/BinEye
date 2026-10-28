/**
 * Selectors for the bits ("Number") sheet view: one word, colour or sign of a number sheet in the
 * document store, the focus of its view state, its rows and converters. Each returns a value that
 * stays equal (`Object.is`, or shallow for `useRowSigns`) while what it reads is unchanged, so a
 * block re-renders only when its own word, sign or focus changes.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md ("Number sheets").
 */
import { useShallow } from 'zustand/react/shallow';
import { NumberDefinition, NumberSheetV2 } from '@shared/format/document';
import {
  BitIntResolution,
  BlockType,
  DefaultIntConverters,
} from '@shared/tools/words/domain/blocks';
import { SheetId } from '@shared/tools/words/domain/sheet';
import { DocumentData, selectNumberSheet, useDocumentStore } from './document-store';
import { selectSheetView, useViewStateStore, ViewState } from './view-state-store';
import { colorOf, isSigned, wordOf } from './document/number-sheet';

/** One row (group) of the sheet: a word size, or the colours */
export interface NumberRow {
  type: BlockType;
  bits: BitIntResolution;
  blocksCount: number;
  visible: boolean;
}

/** The rows of a sheet: every integer size from the resolution down to 8, then the colours */
export interface NumberRows {
  /** The integer rows and the colour row */
  all: NumberRow[];
  integers: NumberRow[];
  color: NumberRow;
}

/** Whether word `(bits, index)` exists in the sheet */
function hasWord(sheet: NumberSheetV2, bits: number, index: number): boolean {
  return index >= 0 && (index + 1) * bits <= sheet.intResolution;
}

// Document store

/** Word `(bits, index)` of a number sheet (0n when there is no such word) */
export function selectWord(
  state: DocumentData,
  sheetId: SheetId,
  bits: number,
  index: number
): bigint {
  const sheet = selectNumberSheet(state, sheetId);
  return sheet && hasWord(sheet, bits, index) ? wordOf(sheet.int, bits, index) : 0n;
}

/** Colour `index` of a number sheet as a 32-bit number (0 when there is no such colour) */
export function selectColorWord(state: DocumentData, sheetId: SheetId, index: number): number {
  const sheet = selectNumberSheet(state, sheetId);
  return sheet && hasWord(sheet, 32, index) ? colorOf(sheet.int, index) : 0;
}

export function selectSign(
  state: DocumentData,
  sheetId: SheetId,
  bits: number,
  index: number
): boolean {
  const sheet = selectNumberSheet(state, sheetId);
  return sheet ? isSigned(sheet, bits, index) : false;
}

/** The sign of every word of a row (a new array each time: compare it shallowly) */
export function selectRowSigns(state: DocumentData, sheetId: SheetId, bits: number): boolean[] {
  const sheet = selectNumberSheet(state, sheetId);
  if (!sheet || bits < 8 || bits > sheet.intResolution) {
    return [];
  }
  return Array.from({ length: sheet.intResolution / bits }, (_, index) =>
    isSigned(sheet, bits, index)
  );
}

const rowsCache = new WeakMap<readonly NumberDefinition[], NumberRows>();

/**
 * The rows for a resolution and its definition rows. The same definitions array (the document
 * keeps it while they don't change) gives the same object.
 */
export function rowsOf(resolution: number, definitions: readonly NumberDefinition[]): NumberRows {
  const cached = rowsCache.get(definitions);
  if (cached && cached.integers[0]?.bits === resolution) {
    return cached;
  }
  const visible = (type: BlockType, bits: number) =>
    definitions.find(d => d.type === type && d.bits === bits)?.visible === true;
  const integers: NumberRow[] = [];
  for (let bits = resolution; bits >= 8; bits /= 2) {
    integers.push({
      type: 'integer',
      bits: bits as BitIntResolution,
      blocksCount: resolution / bits,
      // The resolution's own row is always shown
      visible: bits === resolution || visible('integer', bits),
    });
  }
  const color: NumberRow = {
    type: 'color32',
    bits: 32,
    blocksCount: Math.floor(resolution / 32),
    visible: visible('color32', 32),
  };
  const rows = { all: [...integers, color], integers, color };
  rowsCache.set(definitions, rows);
  return rows;
}

const NO_DEFINITIONS: NumberDefinition[] = [];

export function selectRows(state: DocumentData, sheetId: SheetId): NumberRows {
  const sheet = selectNumberSheet(state, sheetId);
  return rowsOf(sheet?.intResolution ?? 64, sheet?.numberDefinitions ?? NO_DEFINITIONS);
}

/** The converters shown under each block: the sheet's, or the defaults when it has none */
export function selectConverters(state: DocumentData, sheetId: SheetId): readonly string[] {
  return selectNumberSheet(state, sheetId)?.converters ?? DefaultIntConverters;
}

// View-state store

export function selectIsFocused(
  state: ViewState,
  sheetId: SheetId,
  type: BlockType,
  bits: number,
  index: number
): boolean {
  const focused = selectSheetView(state, sheetId).focusedBlock;
  return focused?.type === type && focused.bits === bits && focused.index === index;
}

/** The index of the focused block when it is in row `(type, bits)`, else `null` */
export function selectFocusedIndex(
  state: ViewState,
  sheetId: SheetId,
  type: BlockType,
  bits: number
): number | null {
  const focused = selectSheetView(state, sheetId).focusedBlock;
  return focused?.type === type && focused.bits === bits ? focused.index : null;
}

/** The focused block's row as `"<type>:<bits>"`, or `null` */
export function selectFocusedRow(state: ViewState, sheetId: SheetId): string | null {
  const focused = selectSheetView(state, sheetId).focusedBlock;
  return focused ? `${focused.type}:${focused.bits}` : null;
}

export function selectHasFlag(state: ViewState, sheetId: SheetId, flag: string): boolean {
  return selectSheetView(state, sheetId).flags.includes(flag);
}

// Hooks

export function useWord(sheetId: SheetId, bits: number, index: number): bigint {
  return useDocumentStore(state => selectWord(state, sheetId, bits, index));
}

export function useColorWord(sheetId: SheetId, index: number): number {
  return useDocumentStore(state => selectColorWord(state, sheetId, index));
}

export function useSign(sheetId: SheetId, bits: number, index: number): boolean {
  return useDocumentStore(state => selectSign(state, sheetId, bits, index));
}

export function useRowSigns(sheetId: SheetId, bits: number): boolean[] {
  return useDocumentStore(useShallow(state => selectRowSigns(state, sheetId, bits)));
}

export function useRows(sheetId: SheetId): NumberRows {
  return useDocumentStore(state => selectRows(state, sheetId));
}

export function useConverters(sheetId: SheetId): readonly string[] {
  return useDocumentStore(state => selectConverters(state, sheetId));
}

export function useIsFocused(
  sheetId: SheetId,
  type: BlockType,
  bits: number,
  index: number
): boolean {
  return useViewStateStore(state => selectIsFocused(state, sheetId, type, bits, index));
}

export function useFocusedIndex(sheetId: SheetId, type: BlockType, bits: number): number | null {
  return useViewStateStore(state => selectFocusedIndex(state, sheetId, type, bits));
}

/** The index of the focused block's row among the shown rows, or `null` */
export function useFocusedRowIndex(sheetId: SheetId, rows: NumberRows): number | null {
  const row = useViewStateStore(state => selectFocusedRow(state, sheetId));
  const index = rows.all
    .filter(r => r.visible && r.blocksCount > 0)
    .findIndex(r => `${r.type}:${r.bits}` === row);
  return index === -1 ? null : index;
}

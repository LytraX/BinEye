/**
 * The document as the document store holds it, and the pure functions on its sheet list. Plain
 * data in, plain data out: a function returns its input unchanged when nothing changes.
 * Spec: docs/en/architecture/STATE_MANAGEMENT.md.
 */
import { match } from 'ts-pattern';
import {
  CalculatorSheetV2,
  createNumberSheet,
  DocumentV2,
  DOCUMENT_V2_VERSION,
  isKnownNode,
  SheetV2,
} from '@shared/format/words';
import type { ExtraFields } from '@shared/format/common/extra-fields';
import { SheetId, SheetType, SheetTypes } from '@shared/tools/words/domain/sheet';
import { numberToAZBase } from '@shared/utils/letter-numbers';

/** The document store's state: the v2 document's sheets, by id, and their order */
export interface DocumentData {
  sheets: Record<SheetId, SheetV2>;
  sheetOrder: SheetId[];
  /** The document's own fields that this build doesn't know. No edit changes them */
  extra?: ExtraFields;
}

export function emptyDocument(): DocumentData {
  return { sheets: {}, sheetOrder: [] };
}

export function fromDocument(document: DocumentV2): DocumentData {
  return {
    sheets: Object.fromEntries(document.sheets.map(sheet => [sheet.id, sheet])),
    sheetOrder: document.sheets.map(sheet => sheet.id),
    ...(document.extra ? { extra: document.extra } : {}),
  };
}

export function toDocument({ sheets, sheetOrder, extra }: DocumentData): DocumentV2 {
  return {
    tool: 'words',
    version: DOCUMENT_V2_VERSION,
    sheets: sheetOrder.map(id => sheets[id]),
    ...(extra ? { extra } : {}),
  };
}

/** The sheets in document order */
export function sheetList({ sheets, sheetOrder }: DocumentData): SheetV2[] {
  return sheetOrder.map(id => sheets[id]);
}

/** Count Number Links to a sheet across the document's calculator sheets. */
export function numberLinkCount(data: DocumentData, id: SheetId): number {
  let count = 0;
  for (const sheet of sheetList(data)) {
    if (sheet.type !== 'calculator') continue;
    for (const node of sheet.nodes) {
      if (isKnownNode(node) && node.type === 'number' && node.refId === id) count++;
    }
  }
  return count;
}

// The document format's new number sheet (also used by the VS Code extension's new documents)
export { createNumberSheet };

export function createCalculatorSheet(id: SheetId, displayName: string): CalculatorSheetV2 {
  return {
    id,
    displayName,
    type: 'calculator',
    zoom: 1,
    pan: { x: 0, y: 0 },
    nodes: [],
    edges: [],
  };
}

/** The first default name for a new sheet of a type that no sheet has: "Number A", "Number B", ... */
export function nextSheetName(data: DocumentData, type: SheetType): string {
  const prefix = match(type)
    .with(SheetTypes.Number, () => 'Number')
    .with(SheetTypes.Calculator, () => 'Calculator')
    .exhaustive();
  const names = sheetList(data).map(sheet => sheet.displayName);
  let i = 1;
  let name: string;

  do {
    name = `${prefix} ${numberToAZBase(i++)}`;
  } while (names.includes(name));

  return name;
}

/** Add a sheet at the end; a sheet with the same id is replaced in place */
export function addSheet(data: DocumentData, sheet: SheetV2): DocumentData {
  return {
    sheets: { ...data.sheets, [sheet.id]: sheet },
    sheetOrder: data.sheetOrder.includes(sheet.id)
      ? data.sheetOrder
      : [...data.sheetOrder, sheet.id],
  };
}

export function removeSheet(data: DocumentData, id: SheetId): DocumentData {
  if (!(id in data.sheets)) {
    return data;
  }
  const { [id]: _removed, ...sheets } = data.sheets;
  return { sheets, sheetOrder: data.sheetOrder.filter(sheetId => sheetId !== id) };
}

/** Move a sheet to `index` in the order (clamped) */
export function moveSheet(data: DocumentData, id: SheetId, index: number): DocumentData {
  const from = data.sheetOrder.indexOf(id);
  const to = Math.max(0, Math.min(index, data.sheetOrder.length - 1));
  if (from === -1 || from === to) {
    return data;
  }
  const sheetOrder = data.sheetOrder.filter(sheetId => sheetId !== id);
  sheetOrder.splice(to, 0, id);
  return { ...data, sheetOrder };
}

export function renameSheet(data: DocumentData, id: SheetId, displayName: string): DocumentData {
  const sheet = data.sheets[id];
  if (!sheet || sheet.displayName === displayName) {
    return data;
  }
  return { ...data, sheets: { ...data.sheets, [id]: { ...sheet, displayName } } };
}

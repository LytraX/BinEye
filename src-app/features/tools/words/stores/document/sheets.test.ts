import { DocumentV2 } from '@shared/format/document';
import {
  addSheet,
  createCalculatorSheet,
  createNumberSheet,
  emptyDocument,
  fromDocument,
  moveSheet,
  nextSheetName,
  removeSheet,
  renameSheet,
  sheetList,
  toDocument,
} from './sheets';

const a = createNumberSheet('a', 'Number A');
const b = createNumberSheet('b', 'Number B');
const c = createCalculatorSheet('c', 'Calculator A');
const abc = () => [a, b, c].reduce(addSheet, emptyDocument());

describe('document data', () => {
  it('fromDocument / toDocument keep the sheets, their order and identity', () => {
    const document: DocumentV2 = { tool: 'words', version: 2, sheets: [c, a, b] };
    const data = fromDocument(document);
    expect(data.sheetOrder).toEqual(['c', 'a', 'b']);
    expect(data.sheets.a).toBe(a);
    expect(toDocument(data)).toEqual(document);
    expect(toDocument(data).sheets[0]).toBe(c);
  });

  it('new sheets have the defaults a new sheet always had', () => {
    expect(a).toEqual({
      id: 'a',
      displayName: 'Number A',
      type: 'number',
      int: 0n,
      intResolution: 64,
      signMap: {},
      numberDefinitions: [
        { type: 'integer', bits: 64, visible: true },
        { type: 'integer', bits: 32, visible: true },
        { type: 'integer', bits: 16, visible: true },
        { type: 'integer', bits: 8, visible: true },
        { type: 'color32', bits: 32, visible: true },
      ],
    });
    expect(c).toEqual({
      id: 'c',
      displayName: 'Calculator A',
      type: 'calculator',
      zoom: 1,
      pan: { x: 0, y: 0 },
      nodes: [],
      edges: [],
    });
  });
});

describe('sheet list', () => {
  it('addSheet appends; the same id replaces in place', () => {
    const data = abc();
    expect(sheetList(data)).toEqual([a, b, c]);
    const renamed = { ...a, displayName: 'X' };
    const next = addSheet(data, renamed);
    expect(next.sheetOrder).toBe(data.sheetOrder);
    expect(sheetList(next)).toEqual([renamed, b, c]);
  });

  it('removeSheet removes the sheet and its order entry; a missing id changes nothing', () => {
    const data = abc();
    const next = removeSheet(data, 'b');
    expect(next.sheetOrder).toEqual(['a', 'c']);
    expect(next.sheets).not.toHaveProperty('b');
    expect(data.sheetOrder).toEqual(['a', 'b', 'c']);
    expect(removeSheet(data, 'nope')).toBe(data);
  });

  it('moveSheet moves within bounds; the same position changes nothing', () => {
    const data = abc();
    expect(moveSheet(data, 'c', 0).sheetOrder).toEqual(['c', 'a', 'b']);
    expect(moveSheet(data, 'a', 99).sheetOrder).toEqual(['b', 'c', 'a']);
    expect(moveSheet(data, 'b', 1)).toBe(data);
    expect(moveSheet(data, 'nope', 0)).toBe(data);
  });

  it('renameSheet changes only that sheet; the same name changes nothing', () => {
    const data = abc();
    const next = renameSheet(data, 'b', 'Renamed');
    expect(next.sheets.b.displayName).toBe('Renamed');
    expect(next.sheets.a).toBe(a);
    expect(next.sheetOrder).toBe(data.sheetOrder);
    expect(renameSheet(data, 'b', 'Number B')).toBe(data);
    expect(renameSheet(data, 'nope', 'X')).toBe(data);
  });

  it('nextSheetName takes the first free letter name of the type', () => {
    expect(nextSheetName(emptyDocument(), 'number')).toBe('Number A');
    expect(nextSheetName(abc(), 'number')).toBe('Number C');
    expect(nextSheetName(abc(), 'calculator')).toBe('Calculator B');
    expect(nextSheetName(removeSheet(abc(), 'a'), 'number')).toBe('Number A');
  });
});

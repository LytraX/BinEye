import { shallow } from 'zustand/shallow';
import { normalizeNumberDefinitions, NumberSheetV2, Resolution } from '@shared/format/document';
import { DefaultIntConverters } from '@shared/tools/words/domain/blocks';
import { useDocumentStore } from './document-store';
import { useViewStateStore } from './view-state-store';
import { createCalculatorSheet, createNumberSheet } from './document/sheets';
import { setNumberResolution } from './sheet-actions';
import {
  selectColorWord,
  selectConverters,
  selectFocusedIndex,
  selectFocusedRow,
  selectHasFlag,
  selectIsFocused,
  selectRows,
  selectRowSigns,
  selectSign,
  selectWord,
} from './number-sheet-hooks';

const doc = () => useDocumentStore.getState();
const view = () => useViewStateStore.getState();

function numberSheet(id: string, resolution: Resolution): NumberSheetV2 {
  return {
    ...createNumberSheet(id, id),
    int: 0x11223344_55667788n,
    intResolution: resolution,
    numberDefinitions: normalizeNumberDefinitions(resolution, []),
  };
}

/**
 * `select(state)` before and after `change`: the value must stay the same (`Object.is`, or
 * shallowly equal when `compare` is `shallow`)
 */
function expectUnchanged<T>(
  select: () => T,
  change: () => void,
  compare: (a: T, b: T) => boolean = Object.is
) {
  const before = select();
  change();
  const after = select();
  expect(compare(before, after)).toBe(true);
  return after;
}

beforeEach(() => {
  doc().reset();
  view().reset();
  doc().addSheet(numberSheet('a', 64));
  doc().addSheet(numberSheet('b', 1024));
  doc().addSheet(createCalculatorSheet('c', 'C'));
});

describe('number sheet selectors', () => {
  it('selectWord: its word; edits of other words and sheets keep it', () => {
    const word = () => selectWord(doc(), 'a', 8, 1);
    expect(word()).toBe(0x77n);
    expectUnchanged(word, () => doc().setNumberValue('a', 0x11223344_55667788n ^ 0xffn)); // byte 0
    expectUnchanged(word, () => doc().setNumberValue('b', 5n));
    expectUnchanged(word, () => doc().setNumberSigns('a', { '1:8': true }));
    expectUnchanged(word, () => doc().setNumberFormats('a', ['A2']));
    doc().setNumberValue('a', 0x1234n);
    expect(word()).toBe(0x12n);
    // 1024 bits: the top word
    doc().setNumberValue('b', (1n << 1023n) | 1n);
    expect(selectWord(doc(), 'b', 1024, 0)).toBe((1n << 1023n) | 1n);
    expect(selectWord(doc(), 'b', 8, 127)).toBe(0x80n);
    // No such word, sheet or number sheet
    expect([
      selectWord(doc(), 'a', 8, 8),
      selectWord(doc(), 'x', 8, 0),
      selectWord(doc(), 'c', 8, 0),
    ]).toEqual([0n, 0n, 0n]);
  });

  it('selectColorWord: its colour as a number; other colours keep it', () => {
    const color = () => selectColorWord(doc(), 'a', 1);
    expect(color()).toBe(0x11223344);
    expectUnchanged(color, () => doc().setNumberValue('a', 0x11223344_00000000n));
    expect(selectColorWord(doc(), 'a', 0)).toBe(0);
    expect(selectColorWord(doc(), 'a', 2)).toBe(0);
  });

  it('selectSign and selectRowSigns: other words, rows and values keep them', () => {
    doc().setNumberSigns('a', { '1:8': true });
    const sign = () => selectSign(doc(), 'a', 8, 1);
    const row8 = () => selectRowSigns(doc(), 'a', 8);
    const row16 = () => selectRowSigns(doc(), 'a', 16);
    expect(sign()).toBe(true);
    expect(row8()).toEqual([false, true, false, false, false, false, false, false]);
    expectUnchanged(sign, () => doc().setNumberSigns('a', { '1:8': true, '0:8': true }));
    expectUnchanged(row16, () => doc().setNumberSigns('a', { '1:8': true, '0:8': false }), shallow);
    expectUnchanged(row8, () => doc().setNumberValue('a', 1n), shallow);
    expect(selectRowSigns(doc(), 'b', 8)).toHaveLength(128);
    expect(selectRowSigns(doc(), 'a', 128)).toEqual([]);
  });

  it('selectRows: the same object until the resolution or the rows change', () => {
    const rows = () => selectRows(doc(), 'a');
    expect(rows().all.map(r => [r.type, r.bits, r.blocksCount, r.visible])).toEqual([
      ['integer', 64, 1, true],
      ['integer', 32, 2, true],
      ['integer', 16, 4, true],
      ['integer', 8, 8, true],
      ['color32', 32, 2, true],
    ]);
    expectUnchanged(rows, () => doc().setNumberValue('a', 1n));
    expectUnchanged(rows, () => doc().setNumberSigns('a', { '0:8': true }));
    expectUnchanged(rows, () => doc().setNumberFormats('a', []));
    doc().setNumberDefinitionVisible('a', 'integer', 16, false);
    expect(rows().integers[2].visible).toBe(false);
    // The resolution's own row is always shown
    expect(rows().integers[0].visible).toBe(true);
    doc().setNumberResolution('a', 1024);
    expect(rows().color.blocksCount).toBe(32);
    expect(rows().integers).toHaveLength(8);
    doc().setNumberResolution('a', 16);
    expect(rows().color.blocksCount).toBe(0);
  });

  it('selectConverters: the sheet’s, or the defaults; values keep them', () => {
    const converters = () => selectConverters(doc(), 'a');
    expect(converters()).toBe(DefaultIntConverters);
    doc().setNumberFormats('a', ['A2', 'FLOAT']);
    expect(converters()).toEqual(['A2', 'FLOAT']);
    expectUnchanged(converters, () => doc().setNumberValue('a', 1n));
    expectUnchanged(converters, () => doc().setNumberResolution('a', 128));
    doc().setNumberFormats('a', []);
    expect(converters()).toEqual([]);
  });
});

describe('number sheet view selectors', () => {
  it('selectIsFocused: only the focused block; other sheets and scroll keep it', () => {
    view().setFocusedBlock('a', { type: 'integer', bits: 8, index: 1 });
    const focused = () => selectIsFocused(view(), 'a', 'integer', 8, 1);
    const other = () => selectIsFocused(view(), 'a', 'integer', 8, 2);
    expect([focused(), other()]).toEqual([true, false]);
    expectUnchanged(other, () =>
      view().setFocusedBlock('a', { type: 'integer', bits: 8, index: 3 })
    );
    expect(focused()).toBe(false);
    expectUnchanged(focused, () =>
      view().setFocusedBlock('b', { type: 'integer', bits: 8, index: 1 })
    );
    expectUnchanged(focused, () => view().setVerticalScroll('a', 0.5));
    expect(selectIsFocused(view(), 'a', 'color32', 8, 3)).toBe(false);
  });

  it('selectFocusedIndex and selectFocusedRow', () => {
    const row8 = () => selectFocusedIndex(view(), 'a', 'integer', 8);
    const row16 = () => selectFocusedIndex(view(), 'a', 'integer', 16);
    expect([row8(), row16(), selectFocusedRow(view(), 'a')]).toEqual([null, null, null]);
    view().setFocusedBlock('a', { type: 'integer', bits: 8, index: 1 });
    expect([row8(), row16(), selectFocusedRow(view(), 'a')]).toEqual([1, null, 'integer:8']);
    // A focus change within row 8 doesn't concern row 16, nor the focused row
    expectUnchanged(row16, () =>
      view().setFocusedBlock('a', { type: 'integer', bits: 8, index: 5 })
    );
    expectUnchanged(
      () => selectFocusedRow(view(), 'a'),
      () => view().setFocusedBlock('a', { type: 'integer', bits: 8, index: 6 })
    );
    expect(row8()).toBe(6);
    view().setFocusedBlock('a', { type: 'color32', bits: 32, index: 0 });
    expect([row8(), selectFocusedIndex(view(), 'a', 'color32', 32)]).toEqual([null, 0]);
    view().setFocusedBlock('a', null);
    expect(selectFocusedRow(view(), 'a')).toBe(null);
  });

  it('selectHasFlag', () => {
    const lock = () => selectHasFlag(view(), 'a', 'scroll-lock-horizontal');
    expect(lock()).toBe(false);
    view().setFlags('a', ['scroll-lock-horizontal']);
    expect(lock()).toBe(true);
    expectUnchanged(lock, () => view().setFocusedBlock('a', null));
  });
});

describe('setNumberResolution (sheet action)', () => {
  it('clears the focus when its block no longer exists (B11), keeps it otherwise', () => {
    view().setFocusedBlock('a', { type: 'integer', bits: 32, index: 1 });
    setNumberResolution('a', 128);
    expect(selectFocusedRow(view(), 'a')).toBe('integer:32');
    setNumberResolution('a', 32);
    expect(doc().sheets.a).toMatchObject({ intResolution: 32 });
    expect(view().sheets.a.focusedBlock).toBe(null);

    view().setFocusedBlock('a', { type: 'integer', bits: 32, index: 0 });
    setNumberResolution('a', 64);
    expect(view().sheets.a.focusedBlock).toEqual({ type: 'integer', bits: 32, index: 0 });
    view().setFocusedBlock('a', { type: 'color32', bits: 32, index: 1 });
    setNumberResolution('a', 32);
    expect(view().sheets.a.focusedBlock).toBe(null);
    view().setFocusedBlock('a', { type: 'integer', bits: 32, index: 0 });
    setNumberResolution('a', 16);
    expect(view().sheets.a.focusedBlock).toBe(null);
  });
});

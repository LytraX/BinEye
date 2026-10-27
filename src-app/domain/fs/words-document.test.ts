/**
 * Frozen 1.5.4 contract (D3): every number-only document today's code saves must open in the
 * published 1.5.4. Checked against a frozen copy of 1.5.4's schema, plus the BigInt() call
 * 1.5.4's loadWordsDocument makes on each sheet's int.
 */
import { isWordsDocumentData } from '@shared/format/__frozen__/v1-1.5.4';
import { readFixtureJson } from '@shared/format/test-utils';
import { useBitsStore, useCalculatorStore, useSheetsStore } from '@/words/stores';
import { NUMBER_DOCUMENT_FIXTURES, parseFixture } from '@/words/stores/format-test-utils';

function resetStores() {
  useSheetsStore.getState().reset();
  useBitsStore.getState().reset();
  useCalculatorStore.getState().reset();
  localStorage.clear();
}

function saveFixture(name: string): unknown {
  resetStores();
  useSheetsStore.getState().loadWordsDocument(parseFixture(name));
  return JSON.parse(useSheetsStore.getState().getWordsDocument().toFileData());
}

/** What 1.5.4 does with a document: schema check, then BigInt(int) per sheet */
function opensIn154(data: unknown): boolean {
  if (!isWordsDocumentData(data)) return false;
  try {
    data.sheets.forEach(sheet => BigInt(sheet.int));
    return true;
  } catch {
    return false;
  }
}

afterAll(resetStores);

describe('frozen 1.5.4 contract', () => {
  it.each(NUMBER_DOCUMENT_FIXTURES.filter(name => !name.includes('int-negative')))(
    'a number-only document saved by the current code opens in 1.5.4: %s',
    name => {
      expect(opensIn154(saveFixture(name))).toBe(true);
    }
  );

  it('a new number sheet saved by the current code opens in 1.5.4', () => {
    resetStores();
    useSheetsStore.getState().addSheet('number');
    useSheetsStore.getState().addSheet('number');
    const saved = JSON.parse(useSheetsStore.getState().getWordsDocument().toFileData());
    expect(opensIn154(saved)).toBe(true);
  });

  it('the frozen schema accepts the 1.5.4 fixture and the extension template as written', () => {
    expect(opensIn154(readFixtureJson('1.5.4/document.words.bineye'))).toBe(true);
    expect(opensIn154(readFixtureJson('extension-template/document.words.bineye'))).toBe(true);
  });

  it('a saved negative int ("0x-1") passes the frozen schema but 1.5.4 throws on it', () => {
    // R2 changes this: the writer never emits an int that BigInt() rejects.
    const saved = saveFixture('edge-cases/int-negative.words.bineye');
    expect(isWordsDocumentData(saved)).toBe(true);
    expect(opensIn154(saved)).toBe(false);
  });

  it('a document with a calculator sheet does not open in 1.5.4', () => {
    expect(isWordsDocumentData(saveFixture('feature-calculator/document.words.bineye'))).toBe(
      false
    );
  });
});

import { BitsSheet } from '@data-access/bitssheet';
import { createStorageSuperJson } from './zustand';

interface TestState {
  sheets: Map<string, BitsSheet>;
  activeSheetKey: string | null;
}

describe('createStorageSuperJson', () => {
  afterEach(() => localStorage.clear());

  it('round-trips a session with a number sheet through localStorage', () => {
    const storage = createStorageSuperJson<TestState>();
    const sheet = new BitsSheet('sheet-1', 'Number A', 0xdeadbeefn, 32);

    storage.setItem('test-storage', {
      state: { sheets: new Map([[sheet.id, sheet]]), activeSheetKey: sheet.id },
      version: 0,
    });

    const raw = localStorage.getItem('test-storage');
    expect(raw).toContain('bitssheet');

    const loaded = storage.getItem('test-storage') as { state: TestState } | null;
    const loadedSheet = loaded?.state.sheets.get('sheet-1');

    expect(loaded?.state.activeSheetKey).toBe('sheet-1');
    expect(loadedSheet).toBeInstanceOf(BitsSheet);
    expect(loadedSheet?.displayName).toBe('Number A');
    expect(loadedSheet?.int).toBe(0xdeadbeefn);
    expect(loadedSheet?.intResolution).toBe(32);
  });

  it('returns null for a missing key', () => {
    expect(createStorageSuperJson<TestState>().getItem('missing')).toBeNull();
  });
});

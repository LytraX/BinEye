import { renderHook } from '@testing-library/react';
import { monitorSaveBlocked, useMonitorTexts } from '@/bitsmixer/features/save/save-monitor';
import { countsCsv, useCountsSave } from './use-counts-save';

type Counts = readonly bigint[] | null | undefined;

const saved = (view: string) => useMonitorTexts.getState().texts[view];

describe('saving a list of counts from the Entropy view', () => {
  it('writes each value, its count with every digit, and the name the view gives it', () => {
    expect(countsCsv([3n, 2n ** 64n])).toBe(
      'value,count,hex\n0,3,0x00\n1,18446744073709551616,0x01\n'
    );
    const lines = countsCsv(Array.from({ length: 256 }, () => 0n)).split('\n');
    expect([lines[8], lines[256]]).toEqual(['7,0,0x07', '255,0,0xFF']);
  });

  it('holds the CSV while a list is shown, in a Report’s slot too, and lets go for bytes', async () => {
    const slot = { node: 'report', port: 'in3' };
    const start: { counts: Counts } = { counts: null };
    const { rerender, unmount } = renderHook(
      ({ counts }) => useCountsSave('view', 'Red.csv', counts),
      { initialProps: start }
    );
    // Wired to a list whose counts aren't known, or that isn't 256 counts
    expect(monitorSaveBlocked('view', slot)).toBe('noValue');

    rerender({ counts: [1n, 2n] });
    expect(monitorSaveBlocked('view', slot)).toBeNull();
    expect(saved('view')?.name).toBe('Red.csv');
    let file = '';
    for await (const piece of saved('view')?.pieces?.() ?? [])
      file += new TextDecoder().decode(piece);
    expect(file).toBe('value,count,hex\n0,1,0x00\n1,2,0x01\n');

    rerender({ counts: undefined });
    expect(saved('view')).toBeUndefined();
    rerender({ counts: [1n] });
    unmount();
    expect(saved('view')).toBeUndefined();
  });
});

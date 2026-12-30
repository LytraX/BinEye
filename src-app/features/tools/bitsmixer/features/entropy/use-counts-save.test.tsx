import { renderHook } from '@testing-library/react';
import { monitorSaveBlocked, useMonitorTexts } from '@/bitsmixer/features/save/save-monitor';
import { countsCsv, useCountsSave } from './use-counts-save';

type Counts = readonly bigint[] | null | undefined;

const saved = (view: string) => useMonitorTexts.getState().texts[view];

describe('saving a list of counts from the Entropy view', () => {
  it('writes each value as the view names it, and its count with every digit', () => {
    expect(countsCsv([3n, 2n ** 64n])).toBe('value,count\n0x00,3\n0x01,18446744073709551616\n');
    const lines = countsCsv(Array.from({ length: 256 }, () => 0n)).split('\n');
    expect([lines[8], lines[256]]).toEqual(['0x07,0', '0xFF,0']);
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
    expect(file).toBe('value,count\n0x00,1\n0x01,2\n');

    rerender({ counts: undefined });
    expect(saved('view')).toBeUndefined();
    rerender({ counts: [1n] });
    unmount();
    expect(saved('view')).toBeUndefined();
  });
});

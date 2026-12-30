/**
 * What an Entropy view's Save writes while it draws a list of counts: a CSV of the 256 values and
 * their counts. The list's own bytes are the engine's way to keep numbers, no file for others
 */
import { useEffect, useRef } from 'react';
import { useMonitorTexts } from '@/bitsmixer/features/save/save-monitor';
import { byteName } from '@shared/tools/bitsmixer/entropy/entropy-model';

/** @param counts null: nothing to save; undefined: the view shows bytes, whose Save is its own */
export function useCountsSave(
  view: string,
  name: string,
  counts: readonly bigint[] | null | undefined
) {
  const me = useRef({});
  useEffect(() => {
    if (counts === undefined) return;
    const holder = me.current;
    const pieces = counts && (() => [new TextEncoder().encode(countsCsv(counts))]);
    useMonitorTexts.getState().hold(view, holder, { name, pieces });
    return () => useMonitorTexts.getState().release(view, holder);
  }, [view, name, counts]);
}

export function countsCsv(counts: readonly bigint[]): string {
  return [
    'value,count,hex',
    ...counts.map((count, value) => `${value},${count},${byteName(value).hex}`),
    '',
  ].join('\n');
}

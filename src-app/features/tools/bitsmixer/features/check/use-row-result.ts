/** A Check row's result, as its icon and line show it, from the engine's store */
import { useEngineStore, type EngineState } from '@/bitsmixer/stores/engine-store';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import { rowResult, type RowInfo, type RowResult } from '@shared/tools/bitsmixer/check/row-result';
import type { Tr } from '@shared/tools/bitsmixer/tr';

/**
 * Whether a row is being worked out: its last op has no result, or an old one that wouldn't go by itself
 * (old-results.ts) as nothing tells its age
 */
export function isRowRunning(s: EngineState, final: string): boolean {
  const result = s.results[final];
  const isTimed = result?.key !== undefined && s.keys[final] !== undefined;
  return !result || (s.status[final]?.state === 'running' && !isTimed);
}

export function useRowResult(t: Tr, check: string, row: CheckRow, info: RowInfo): RowResult {
  const ends = info.ends;
  const final = useEngineStore(s => (ends ? s.results[ends.final] : undefined));
  const running = useEngineStore(s => !!ends && isRowRunning(s, ends.final));
  const cancelled = useEngineStore(s => !!ends && s.cancelled[ends.final] === true);
  if (cancelled && !row.disabled && !info.why)
    return { state: 'notChecked', line: t('tools.bitsmixer.strip.cancelled'), error: false };
  return rowResult(t, check, row, info, final, running);
}

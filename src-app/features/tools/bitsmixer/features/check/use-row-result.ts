/** A Check row's result, as its icon and line show it, from the engine's store */
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import type { CheckRow } from '@shared/tools/bitsmixer/projection/check';
import { rowResult, type RowInfo, type RowResult } from '@shared/tools/bitsmixer/check/row-result';
import type { Tr } from '@shared/tools/bitsmixer/tr';

export function useRowResult(t: Tr, check: string, row: CheckRow, info: RowInfo): RowResult {
  const ends = info.ends;
  const final = useEngineStore(s => (ends ? s.results[ends.final] : undefined));
  const running = useEngineStore(s => (ends ? s.status[ends.final]?.state === 'running' : false));
  const cancelled = useEngineStore(s => !!ends && s.cancelled[ends.final] === true);
  if (cancelled && !row.disabled && !info.why)
    return { state: 'notChecked', line: t('tools.bitsmixer.strip.cancelled'), error: false };
  return rowResult(t, check, row, info, final, running);
}

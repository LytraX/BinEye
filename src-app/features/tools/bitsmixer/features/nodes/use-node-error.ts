import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import { errorKind } from '@shared/tools/bitsmixer/ops';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

/** The error a node's own run gave; none for one that reached it from another node */
export function useNodeError(nodeId: string): BmErrorInfo | undefined {
  return useEngineStore(s => {
    const status = s.status[nodeId];
    const error = status?.state === 'error' ? status.error : s.results[nodeId]?.error;
    if (error && errorKind(error.key) === 'covered') return undefined;
    return error?.node && error.node !== nodeId ? undefined : error;
  });
}

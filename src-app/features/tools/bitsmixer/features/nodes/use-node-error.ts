import type { BmErrorInfo } from '@shared/tools/bitsmixer/client/types';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

/** The error a node's own run gave; none for one that reached it from another node */
export function useNodeError(nodeId: string): BmErrorInfo | undefined {
  return useEngineStore(s => {
    const status = s.status[nodeId];
    const error = status?.state === 'error' ? status.error : s.results[nodeId]?.error;
    return error?.node && error.node !== nodeId ? undefined : error;
  });
}

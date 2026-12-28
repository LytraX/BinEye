/** What an op says of its own result, as JSON on an internal output that its node alone reads */
import { useMemo } from 'react';
import { ownOutputsAsked, usePortHead } from '@/bitsmixer/features/nodes/use-wired-source';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

const PORT = 'facts';

/** The facts of a node of such an op (null: not one, or not known yet) */
export function useOwnFacts<Facts>(nodeId: string | null): Facts | null {
  const asked = useEngineStore(s => !!nodeId && ownOutputsAsked(nodeId, s.results[nodeId]));
  const head = usePortHead(asked ? nodeId : null, PORT)?.head;
  return useMemo(() => {
    if (!head) return null;
    try {
      return JSON.parse(new TextDecoder().decode(head)) as Facts;
    } catch {
      return null;
    }
  }, [head]);
}

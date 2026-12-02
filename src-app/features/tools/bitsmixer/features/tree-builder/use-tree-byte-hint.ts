import { useEffect, useState } from 'react';
import { treeDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

type Hint = 'text' | 'json' | 'binary';

/** Read the classification of the bytes wired now, never the bytes themselves. */
export function useTreeByteHint(node: string, port: string, on: boolean): Hint | undefined {
  const id = treeDetectId(node, port);
  const key = useEngineStore(s => (on ? s.keys[id] : undefined));
  const [answer, setAnswer] = useState<{ key: string; hint: Hint }>();
  useEffect(() => {
    if (!key) return;
    let active = true;
    const request = async () => {
      try {
        const client = await runtime.ensureClient();
        if (!active) return;
        const result = await client.request(id, 'content', 0, 4, { priority: 9 }).result;
        const hint = new TextDecoder().decode(result.bytes);
        if (active) setAnswer({ key, hint: hint === 'text' || hint === 'json' ? hint : 'binary' });
      } catch {
        if (active) setAnswer(undefined);
      }
    };
    void request();
    return () => {
      active = false;
    };
  }, [id, key]);
  return answer && answer.key === key ? answer.hint : undefined;
}

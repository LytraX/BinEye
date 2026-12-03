/**
 * A choice an op makes itself (Parse CSV's Detect): while the parameter holds that value, its
 * field names what the op chose ("Detect: Semicolon"), as the Text view's encoding picker names
 * what Auto found ("Auto: windows-1253"). The op gives its choice on an internal output, computed
 * once in its own run, so the page never decides it again.
 */
import { useEffect, useState } from 'react';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

/** By op: the parameter, the value that lets the op choose, and the output it names its choice on */
export const OP_CHOICES: Readonly<
  Record<string, { param: string; value: string; port: string; none: string }>
> = {
  'parse.csv.parse': { param: 'delimiter', value: 'detect', port: 'chosen', none: 'none' },
};

const PRIORITY = 4;

/**
 * The op's choice on `port` (null: not watched), read again when the node's value changes; null
 * while it runs, and when it fails (the node's error says why)
 */
export function useOpChoice(nodeId: string, port: string | null): string | null {
  const key = useEngineStore(s => s.keys[nodeId]);
  const [chosen, setChosen] = useState<string | null>(null);
  useEffect(() => {
    if (!port) {
      setChosen(null);
      return;
    }
    let gone = false;
    void runtime.ensureClient().then(async client => {
      try {
        const w = await client.request(nodeId, port, 0, 64, { priority: PRIORITY }).result;
        if (!gone) setChosen(new TextDecoder().decode(w.bytes) || null);
      } catch {
        if (!gone) setChosen(null);
      }
    });
    return () => {
      gone = true;
    };
  }, [nodeId, port, key]);
  return chosen;
}

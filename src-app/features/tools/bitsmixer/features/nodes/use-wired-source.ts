/**
 * What's wired into a node's input or parameter port, and its result (task 120 fix 2): through
 * `wiredSource`, so a wire from a Tree monitor's pin reads the pin's hidden op, not the monitor.
 */
import { useMemo } from 'react';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { wiredSource, type WiredSource } from '@/bitsmixer/stores/ports';
import type { StripResult } from '@/bitsmixer/stores/engine-store';

export function useWiredSource(
  nodeId: string,
  port: string
): { source: WiredSource | null; result: StripResult | undefined } {
  // A string key, so the selector is stable while the wire is the same
  const key = useSheetStore(s => {
    const w = wiredSource(s, { node: nodeId, port });
    return w ? JSON.stringify(w) : '';
  });
  const source = useMemo<WiredSource | null>(
    () => (key ? (JSON.parse(key) as WiredSource) : null),
    [key]
  );
  const result = useEngineStore(s => (source ? s.results[source.resultId] : undefined));
  return { source, result };
}

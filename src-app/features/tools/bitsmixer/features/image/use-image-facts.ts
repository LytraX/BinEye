/**
 * What an image value is, from its trailer: the line a result strip, a Hex view and a Save to file
 * say of it ("8,160 × 6,120 · RGBA 8"). Read again when the node's value key changes; the last ones
 * stay a moment meanwhile, as most values come at once.
 */
import { useEffect, useState } from 'react';
import { isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { readImageInfo } from '@shared/tools/bitsmixer/image-read';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

/** How long the last value's facts stay while the next is made, in ms */
const HOLD = 300;

/**
 * The facts of the image a node's port gives (its first output when absent), while `active`.
 * `exact`: null as soon as the value changes
 */
export function useImageFacts(
  node: string | null,
  port: string | undefined,
  active: boolean,
  exact = false
): ImageInfo | null {
  const loads = useSheetStore(s => s.loads);
  const key = useValueKey(node, port);
  const place = JSON.stringify([loads, node, port]);
  const [read, setRead] = useState<{ key: string; place: string; info: ImageInfo | null }>();
  /** The value whose facts have been waited for long enough */
  const [late, setLate] = useState<string>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!node || !active || key === undefined) return;
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    runtime
      .ensureClient()
      .then(client => readImageInfo(client, node, port, { signal: stop.signal }))
      .then(
        info => {
          if (!stop.signal.aborted) setRead({ key, place, info });
        },
        (error: unknown) => {
          // Any other failure is the value's own, which its row or view says
          if (!stop.signal.aborted && isRetryable(error))
            timer = setTimeout(() => setRetry(n => n + 1), 50);
        }
      );
    return () => {
      clearTimeout(timer);
      stop.abort();
    };
  }, [node, port, active, key, place, retry]);
  const current = read?.key === key;
  useEffect(() => {
    if (current || key === undefined) return;
    const timer = setTimeout(() => setLate(key), HOLD);
    return () => clearTimeout(timer);
  }, [current, key]);
  if (!active || read?.place !== place) return null;
  return current || (!exact && key !== late) ? read.info : null;
}

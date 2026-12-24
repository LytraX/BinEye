/**
 * What an image value is, from its trailer: the line a result strip, a Hex view and a Save to file
 * say of it ("8,160 × 6,120 · RGBA 8"). Read again when the node's value key changes.
 */
import { useEffect, useState } from 'react';
import i18n from 'i18next';
import { isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { readImageInfo } from '@shared/tools/bitsmixer/image-read';
import type { ImageInfo } from '@shared/tools/bitsmixer/image-value';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useValueKey } from '@/bitsmixer/stores/engine-store';

/** An image's size and pixel format, with what it left out of its bytes when `leftOut` */
export function imageFactsText(info: ImageInfo, leftOut = false): string {
  const number = (n: number) => n.toLocaleString(i18n.language);
  const said = [
    `${number(info.width)} × ${number(info.height)}`,
    i18n.t(`tools.bitsmixer.image.formats.${info.format}`),
  ];
  if (leftOut && info.leftOut > 0)
    said.push(
      i18n.t('tools.bitsmixer.image.leftOut', {
        count: info.leftOut,
        formatted: number(info.leftOut),
      })
    );
  return said.join(' · ');
}

/** The facts of the image a node's port gives (its first output when absent), while `active` */
export function useImageFacts(
  node: string | null,
  port: string | undefined,
  active: boolean
): ImageInfo | null {
  const key = useValueKey(node, port);
  const [read, setRead] = useState<{ key: string | undefined; info: ImageInfo | null }>();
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
          if (!stop.signal.aborted) setRead({ key, info });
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
  }, [node, port, active, key, retry]);
  return active && read && read.key === key ? read.info : null;
}

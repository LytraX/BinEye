/**
 * Whether an encoding's codec is here, loading it when it isn't: the CJK encodings are
 * a chunk of their own (encodings.ts, `loadEncoding`), loaded the first time one is shown. A view
 * draws nothing in an encoding until this is true.
 */
import { useEffect, useState } from 'react';
import { loadEncoding, type TextEncoding } from '@shared/tools/bitsmixer/encodings/encodings';

/** `failed`: it couldn't be loaded, so what needs no text goes on without it */
export function useEncodingState(enc: TextEncoding): 'ready' | 'loading' | 'failed' {
  const [failed, setFailed] = useState<string | null>(null);
  const [, bump] = useState(0);
  const { id, ready } = enc;
  useEffect(() => {
    if (ready) return;
    let gone = false;
    void loadEncoding(id).then(
      () => !gone && bump(n => n + 1),
      error => {
        console.warn('BitsMixer: an encoding didn’t load', error);
        if (!gone) setFailed(id);
      }
    );
    return () => {
      gone = true;
    };
  }, [id, ready]);
  if (ready) return 'ready';
  return failed === id ? 'failed' : 'loading';
}

export const useEncodingReady = (enc: TextEncoding): boolean => useEncodingState(enc) === 'ready';

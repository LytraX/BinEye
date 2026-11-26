/**
 * Whether an encoding's codec is here, loading it when it isn't (task 135): the CJK encodings are
 * a chunk of their own (encodings.ts, `loadEncoding`), loaded the first time one is shown. A view
 * draws nothing in an encoding until this is true.
 */
import { useEffect, useState } from 'react';
import { loadEncoding, type TextEncoding } from '@shared/tools/bitsmixer/encodings/encodings';

export function useEncodingReady(enc: TextEncoding): boolean {
  const [, bump] = useState(0);
  const ready = enc.ready;
  useEffect(() => {
    if (ready) return;
    let gone = false;
    void loadEncoding(enc.id).then(() => {
      if (!gone) bump(n => n + 1);
    });
    return () => {
      gone = true;
    };
  }, [enc.id, ready]);
  return ready;
}

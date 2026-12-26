/**
 * What Read QR says of the picture, from its internal output: how many codes it has, and how the
 * chosen one's bytes are read as text.
 */
import { useMemo } from 'react';
import { ownOutputsAsked, usePortHead } from '@/bitsmixer/features/nodes/use-wired-source';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';

const PORT = 'facts';

/** The op's own JSON (read_qr.cpp, chosen) */
export interface QrFacts {
  count: number;
  /** The chosen code; none when the picture hasn't got it */
  code?: number;
  /** Which encoding its text is in: the code states it, its bytes are UTF-8 or not, or they're
   *  all in a mode with an encoding of its own (Kanji) */
  rule?: 'stated' | 'utf8' | 'latin1' | 'mode' | 'unknown' | 'bytes';
  /** Several where a part of the code is written as Kanji */
  encodings?: string[];
  /** Sequences that the encoding doesn't have */
  wrong?: number;
}

/** The facts of a Read QR (null: not one, or not known yet) */
export function useQrFacts(nodeId: string | null): QrFacts | null {
  const asked = useEngineStore(s => !!nodeId && ownOutputsAsked(nodeId, s.results[nodeId]));
  const head = usePortHead(asked ? nodeId : null, PORT)?.head;
  return useMemo(() => {
    if (!head) return null;
    try {
      return JSON.parse(new TextDecoder().decode(head)) as QrFacts;
    } catch {
      return null;
    }
  }, [head]);
}

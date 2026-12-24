/**
 * What Decode image says of the file it read, from its internal output: the frames there are to pick
 * from, the picked one's delay and place, and what the file asks for that isn't applied. While the
 * next frame is made, or one is refused, the file's last facts stay: its rows don't come and go.
 */
import { useEffect, useState } from 'react';
import { errorInfoOf, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { converterReceiver, DECODE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

const PORT = 'facts';
const MAX_FACTS = 16 * 1024;
const NO_FRAME = `${DECODE_IMAGE}.errors.noFrame`;

/** The op's own JSON (decode_image.cpp, factsText) */
export interface DecodeFacts {
  frames: number;
  /** The first number to pick: 0 when the file's own picture isn't in the animation */
  first: number;
  /** The picked frame and its place; none in a file with one picture */
  frame?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  /** A fraction of a second, as the file has it; 0 parts mean 100 */
  delay?: number;
  delayOf?: number;
  /** The palette's */
  colours?: number;
  profile?: string;
  gamma?: string;
  hdr?: string;
  /** The Exif one, 2 to 8 */
  orientation?: number;
  /** A chunk the picture's kind has no use for */
  unused?: string;
  /** The whole rows before the damage, and the picture's */
  rows?: number;
  of?: number;
  damage?: { key: string; values: Record<string, string> };
}

export interface DecodeState {
  /** The value's, or the last ones while the next are read; null when it was refused */
  facts: DecodeFacts | null;
  /** The numbers to pick a frame by; null in a file with one picture, and while they aren't known */
  pick: FramePick | null;
}

export interface FramePick {
  first: number;
  last: number;
}

/** More than one picture: a frame past the only one is refused with that count */
export const hasFrames = (pick: FramePick | null): pick is FramePick =>
  pick !== null && pick.last > pick.first;

const NONE: DecodeState = { facts: null, pick: null };

/** The facts of a Decode image, by its engine id (null: not one) */
export function useDecodeFacts(nodeId: string | null): DecodeState {
  const loads = useSheetStore(s => s.loads);
  const key = useValueKey(nodeId, PORT);
  const failed = useEngineStore(s => (nodeId ? !!s.results[nodeId]?.error : false));
  const { source } = useWiredSource(nodeId ?? '', 'in');
  const file = useValueKey(source?.resultId, source?.port);
  const [held, setHeld] = useState<{ place: string; file: string | undefined } & DecodeState>();
  const [retry, setRetry] = useState(0);
  const place = JSON.stringify([loads, nodeId]);

  useEffect(() => {
    if (!nodeId || key === undefined) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    runtime
      .ensureClient()
      .then(client => client.request(nodeId, PORT, 0, MAX_FACTS, { priority: 3 }).result)
      .then(
        w => {
          if (gone) return;
          const facts = JSON.parse(new TextDecoder().decode(w.bytes)) as DecodeFacts;
          const pick =
            facts.frame === undefined ? null : { first: facts.first, last: facts.frames };
          setHeld({ place, file, facts, pick });
        },
        (error: unknown) => {
          if (gone) return;
          if (isRetryable(error)) {
            timer = setTimeout(() => setRetry(n => n + 1), 50);
            return;
          }
          const why = errorInfoOf(error);
          const count = why?.key === NO_FRAME ? Number(why.values.count) : NaN;
          setHeld(last => {
            // The same file still has its frames; of another one only what the refusal says is known
            if (last?.place === place && last.file === file && last.pick)
              return { ...last, facts: null };
            return count > 0
              ? { place, file, facts: null, pick: { first: 1, last: count } }
              : undefined;
          });
        }
      );
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [nodeId, key, file, place, retry]);

  const wired = source !== null || (nodeId !== null && converterReceiver(nodeId) !== null);
  if (!wired || held?.place !== place) return NONE;
  return failed && held.facts ? { ...NONE, pick: held.pick } : held;
}

/**
 * What Decode image says of the file it read, from its internal output: the frames there are to pick
 * from, the picked one's delay and place, and what the file asks for that isn't applied. While the
 * next frame is made, or one is refused, the file's last facts stay: its rows don't come and go. A
 * sheet shown again starts with what is known of its files, so its nodes come back at their height.
 */
import { useEffect, useMemo, useState } from 'react';
import { errorInfoOf, isRetryable } from '@shared/tools/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { windowValueKey } from '@/bitsmixer/engine/value-keys';
import { converterReceiver, DECODE_IMAGE } from '@shared/tools/bitsmixer/projection/converters';
import { useWiredSource } from '@/bitsmixer/features/nodes/use-wired-source';
import { useEngineStore, useValueKey } from '@/bitsmixer/stores/engine-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';

const PORT = 'facts';
const MAX_FACTS = 16 * 1024;
const NO_FRAME = `${DECODE_IMAGE}.errors.noFrame`;
const ONE_PICTURE = `${DECODE_IMAGE}.errors.onePicture`;
const ONE_FRAME = `${DECODE_IMAGE}.errors.oneFrame`;
/** What Keep damaged may give no picture for: no whole row is sure to be right */
const DAMAGE = new Set(
  [
    'endsInRow',
    'damagedRow',
    'endsInScan',
    'damagedScan',
    'badSegment',
    'badIndex',
    'checksum',
    'fileEnds',
    'notChunk',
    'noData',
    'pastRow',
    'pastPicture',
  ].map(key => `${DECODE_IMAGE}.errors.${key}`)
);

/** Exif's: 1 is the picture as it's stored */
export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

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
  /** The palette is the frame's own, not the file's */
  own?: boolean;
  profile?: string;
  gamma?: string;
  hdr?: string;
  /** None when the file states none, or a number that isn't one */
  orientation?: Orientation;
  /** A chunk the picture's kind has no use for */
  unused?: string;
  /** The byte of each pixel that is no colour and no alpha, and isn't always 0 */
  spare?: 1 | 2 | 3 | 4;
  /** Pixels that a run-length encoded picture leaves out */
  skipped?: number;
  /** Other pictures in the file, which aren't read */
  pictures?: number;
  /** The scans that would make the picture finer aren't all there */
  coarse?: boolean;
  /** Every row came, and not the mark that ends the file */
  noEnd?: boolean;
  /** The data ends in zeros, which were read as pixels and may be none */
  emptyEnd?: boolean;
  /** The rows kept, and the picture's */
  rows?: number;
  of?: number;
  damage?: { key: string; values: Record<string, string> };
  svg?: SvgFacts;
}

/** What an SVG was drawn as, by Decode image or by Draw SVG (svg.cpp, facts) */
export interface SvgFacts {
  width: number;
  height: number;
  /** What it holds that isn't drawn, and how often */
  missing?: Partial<Record<SvgMissing, number>>;
  /** Every pixel is as the ground it's drawn on */
  blank?: boolean;
}

export type SvgMissing =
  | 'text'
  | 'image'
  | 'html'
  | 'mask'
  | 'filter'
  | 'pattern'
  | 'marker'
  | 'blend'
  | 'clip'
  | 'animation'
  | 'script'
  | 'style'
  | 'colour'
  | 'outside'
  | 'itself'
  | 'damaged';

export interface DecodeState {
  /** The value's, or the last ones while the next are read; null when it was refused */
  facts: DecodeFacts | null;
  /** The numbers to pick a frame by; null in a file with one picture, and while they aren't known */
  pick: FramePick | null;
  /** The file's last facts, through a refused frame too: only what is the same for all of them */
  file: DecodeFacts | null;
  /** Refused for its damage */
  damaged?: boolean;
}

export interface FramePick {
  first: number;
  last: number;
  /** One picture that is all there is: nothing to pick, or to take as stored */
  still?: boolean;
}

/** An animation, or one frame that is only a part of its canvas */
export const hasFrames = (pick: FramePick | null): pick is FramePick =>
  pick !== null && !pick.still;

const NONE: DecodeState = { facts: null, pick: null, file: null };

/** What a value gave, by the value's key and by its file's: node ids repeat between sheets */
const known = new Map<string, DecodeState>();
const MOST_KNOWN = 200;

function learn(key: string | undefined, state: DecodeState): void {
  if (key === undefined) return;
  known.delete(key);
  known.set(key, state);
  if (known.size > MOST_KNOWN) known.delete(known.keys().next().value as string);
}

/** What is known of a value the engine hasn't given on this sheet yet */
function recall(nodeId: string, source: { resultId: string; port?: string } | null): DecodeState {
  if (!source) return NONE;
  const keys = runtime.keysToCome();
  const own = windowValueKey(keys, nodeId, PORT);
  const file = windowValueKey(keys, source.resultId, source.port);
  const same = file === undefined ? undefined : known.get(file);
  return (
    (own === undefined ? undefined : known.get(own)) ?? (same ? { ...same, facts: null } : NONE)
  );
}

/** The facts of a Decode image, by its engine id (null: not one) */
export function useDecodeFacts(nodeId: string | null): DecodeState {
  const loads = useSheetStore(s => s.loads);
  const key = useValueKey(nodeId, PORT);
  const error = useEngineStore(s => (nodeId ? s.results[nodeId]?.error?.key : undefined));
  const { source } = useWiredSource(nodeId ?? '', 'in');
  const fileKey = useValueKey(source?.resultId, source?.port);
  const [held, setHeld] = useState<{ place: string; fileKey: string | undefined } & DecodeState>();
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
          const state: DecodeState = { facts, pick, file: facts };
          setHeld({ place, fileKey, ...state });
          learn(key, state);
          learn(fileKey, state);
        },
        (error: unknown) => {
          if (gone) return;
          if (isRetryable(error)) {
            timer = setTimeout(() => setRetry(n => n + 1), 50);
            return;
          }
          const why = errorInfoOf(error);
          const pick =
            why?.key === NO_FRAME
              ? { first: Number(why.values.first), last: Number(why.values.last) }
              : why?.key === ONE_PICTURE
                ? { first: 1, last: 1, still: true }
                : why?.key === ONE_FRAME
                  ? { first: 1, last: 1 }
                  : null;
          setHeld(last => {
            // The same file still has its frames; of another one only what the refusal says is known
            if (last?.place === place && last.fileKey === fileKey && last.pick)
              return { ...last, facts: null };
            return { ...NONE, place, fileKey, pick };
          });
        }
      );
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [nodeId, key, fileKey, place, retry]);

  const wired = source !== null || (nodeId !== null && converterReceiver(nodeId) !== null);
  const recalled = useMemo(
    () => (nodeId ? recall(nodeId, source) : NONE),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each sheet shown
    [place]
  );
  if (!wired) return NONE;
  const state = held?.place === place ? held : recalled;
  if (error === undefined) return state;
  return { ...state, facts: null, damaged: DAMAGE.has(error) };
}

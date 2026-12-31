/**
 * What Decode image says of the file it read, in its internal output `facts`: its own JSON
 * (decode_image.cpp, factsText), and what of it says that a picture isn't whole
 */
import type { BmErrorInfo } from './client/types';
import { DECODE_IMAGE } from './projection/converters';
import type { Translate } from './limit-text';
import { errorText } from './ops';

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

/** A sentence of the node's, by its key */
export interface DecodeNote {
  key: string;
  text: string;
}

/** What was kept of a damaged picture, and why the rest wasn't */
export function keptText(
  t: Translate,
  { rows = 0 }: DecodeFacts,
  damage: BmErrorInfo,
  opId: string = DECODE_IMAGE
): string {
  return t('tools.bitsmixer.nodes.decode.kept', {
    count: rows,
    rows: rows.toLocaleString('en-US'),
    why: errorText(damage, opId),
  });
}

/** What a picture lacks that was made all the same */
export function lackNotes(t: Translate, facts: DecodeFacts): DecodeNote[] {
  const K = 'tools.bitsmixer.nodes.decode';
  return [
    ...(facts.damage ? [{ key: `${K}.kept`, text: keptText(t, facts, facts.damage) }] : []),
    ...(['coarse', 'noEnd', 'emptyEnd'] as const).flatMap(lack =>
      facts[lack] ? [{ key: `${K}.${lack}`, text: t(`tools.bitsmixer.nodes.decode.${lack}`) }] : []
    ),
  ];
}

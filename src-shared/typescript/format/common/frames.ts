/**
 * A sheet's frames as documents hold them, in both tools' formats: the sheet's `frames`, a list of
 * its own beside the nodes. A BinEye that doesn't know frames keeps the list and shows nothing.
 *
 * A frame only marks a place on the sheet, so nothing wrong in one may stop the document from
 * opening: the reader takes any value, leaves out what isn't a frame and never fails.
 */
import { extraOf, type ExtraFields } from './extra-fields';

export interface SheetFrame {
  /** One of the sheet's frames; apart from the nodes' ids */
  id: string;
  title?: string;
  /** One of `COLOUR_NAMES`, or a newer BinEye's, drawn as the first one */
  colour: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The fields this build doesn't know, written back */
  extra?: ExtraFields;
}

/** The frames a sheet can have; more in a document are left out */
export const FRAMES_MAX = 500;
/** The longest title, in characters; a longer one is refused where it's given, and cut in a document */
export const FRAME_TITLE_MAX = 200;
export const FRAME_MIN_WIDTH = 120;
export const FRAME_MIN_HEIGHT = 80;

/** The frames of a sheet without any: always the same list, so nothing sees a change in it */
export const NO_FRAMES: readonly SheetFrame[] = Object.freeze([]);

const ID = /^[A-Za-z0-9._-]{1,64}$/;
const FIELDS = ['id', 'title', 'colour', 'x', 'y', 'width', 'height'];

/** Past this a place is no place on a sheet, and adding a size to it loses the size */
const FARTHEST = 1e9;
const coordinate = (value: unknown): value is number =>
  typeof value === 'number' && Math.abs(value) <= FARTHEST;

const titleLine = (text: string) => [
  ...text
    .replace(/[\p{Cc}\u2028\u2029]+/gu, ' ')
    .trim()
    .normalize('NFC'),
];

/** Whether a title would be cut */
export const isFrameTitleLong = (text: string) => titleLine(text).length > FRAME_TITLE_MAX;

/** A title as it's kept: one line, trimmed, its letters composed (NFC), at most `FRAME_TITLE_MAX` */
export const cleanFrameTitle = (text: string) =>
  titleLine(text).slice(0, FRAME_TITLE_MAX).join('').trimEnd();

function readFrame(value: unknown): SheetFrame | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const { id, x, y, width, height } = raw;
  if (typeof id !== 'string' || !ID.test(id)) return null;
  if (!coordinate(x) || !coordinate(y) || !coordinate(width) || !coordinate(height)) return null;
  if (width <= 0 || height <= 0) return null;
  const title = typeof raw.title === 'string' ? cleanFrameTitle(raw.title) : '';
  const extra = extraOf(raw, FIELDS);
  return {
    id,
    ...(title ? { title } : {}),
    colour: typeof raw.colour === 'string' ? raw.colour : 'c1',
    x,
    y,
    width: Math.max(width, FRAME_MIN_WIDTH),
    height: Math.max(height, FRAME_MIN_HEIGHT),
    ...(extra ? { extra } : {}),
  };
}

/**
 * A document's `frames`, whatever it holds: an entry that isn't a frame, or has the id of one
 * before it, is left out, and so are those past `FRAMES_MAX`
 */
export function readFrames(value: unknown): readonly SheetFrame[] {
  if (!Array.isArray(value)) return NO_FRAMES;
  const frames = new Map<string, SheetFrame>();
  for (const entry of value) {
    if (frames.size === FRAMES_MAX) break;
    const frame = readFrame(entry);
    if (frame && !frames.has(frame.id)) frames.set(frame.id, frame);
  }
  return frames.size ? [...frames.values()] : NO_FRAMES;
}

/** The frames as a sheet's field in a document: no field without any */
export function framesToDoc(frames: readonly SheetFrame[] | undefined): {
  frames?: Record<string, unknown>[];
} {
  if (!frames?.length) return {};
  return {
    frames: frames.map(({ id, title, colour, x, y, width, height, extra }) => ({
      id,
      ...(title ? { title } : {}),
      colour,
      x,
      y,
      width,
      height,
      ...extra,
    })),
  };
}

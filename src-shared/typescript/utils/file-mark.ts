/**
 * What a file was when BinEye read or last wrote it, for a Save to tell whether another program has
 * changed it since: `<size>:<time>:<hash>`. Files of the same size and time count as the same without
 * a look at their bytes. The desktop host makes its own marks (FileMark.h) and compares them itself.
 */
import { sha256 } from '../format/bitsmixer/sha256';

const SAMPLE = 64 * 1024;

export interface MarkedFile {
  size: number;
  /** Its time, as the host gives it */
  time: number | string;
  /** Exactly these bytes */
  read: (at: number, length: number) => Promise<Uint8Array>;
}

/**
 * The file's mark now: `was`, when the size and the time are still those. The hash is of its first,
 * middle and last 64 KiB, as a document of gigabytes isn't read for every Save, or `whole`
 */
export async function fileMark(
  { size, time, read }: MarkedFile,
  was: string | null = null,
  whole = false
): Promise<string> {
  const front = `${size}:${time}:`;
  if (was?.startsWith(front)) return was;
  const far = size - SAMPLE;
  const parts =
    whole || size <= 3 * SAMPLE
      ? [await read(0, size)]
      : await Promise.all([0, Math.floor(far / 2), far].map(at => read(at, SAMPLE)));
  const bytes = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return front + sha256(bytes);
}

const sizeOf = (mark: string) => mark.slice(0, mark.indexOf(':'));
const hashOf = (mark: string) => mark.slice(mark.lastIndexOf(':') + 1);

/** Whether the bytes of two marks differ: another time alone isn't a change, nor is no mark */
export const isOtherFile = (was: string | null | undefined, now: string | null): boolean =>
  !!was && !!now && (sizeOf(was) !== sizeOf(now) || hashOf(was) !== hashOf(now));

/** A browser's File, for `fileMark` */
export const markedBlob = (file: File): MarkedFile => ({
  size: file.size,
  time: file.lastModified,
  read: async (at, length) => new Uint8Array(await file.slice(at, at + length).arrayBuffer()),
});

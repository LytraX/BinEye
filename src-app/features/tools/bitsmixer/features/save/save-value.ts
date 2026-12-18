/**
 * Save the data as a file… on a monitor (UI.md, "Saving a monitor's data"): the value wired into
 * the monitor, as bytes, into a file the user chooses, through the same save paths as an embedded
 * source's entry (links.ts, `saveBytesAs`). The value is read from the engine a window at a time
 * and each window written at its offset before the next is read, so it's never held whole.
 *
 * Its suggested name is the monitor's name, else the name of the node upstream, with an extension
 * from the bytes' type (`save-name.ts`).
 */

/** The bytes one window carries, read and written */
export const SAVE_CHUNK = 1024 * 1024;
/** Why Save the data as a file… is greyed, or null when it isn't */
export type SaveBlocked = 'noValue' | 'failed' | 'cancelled' | null;

export function saveBlocked(facts: {
  wired: boolean;
  missingInput: boolean;
  cancelled: boolean;
  failed: boolean;
}): SaveBlocked {
  if (!facts.wired || facts.missingInput) return 'noValue';
  if (facts.cancelled) return 'cancelled';
  if (facts.failed) return 'failed';
  return null;
}

/** A save the user stopped (its notice's Cancel) */
export class SaveCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'SaveCancelled';
  }
}

/** The value being saved changed (an edit upstream) after its first bytes were written */
export class SaveValueChanged extends Error {
  constructor() {
    super('the value changed while it was being saved');
    this.name = 'SaveValueChanged';
  }
}

/** A window of the value: shorter than asked at its end */
export type ReadWindow = (offset: number, length: number) => Promise<Uint8Array>;
/** Bytes written at an offset; `last` ends the file (it's flushed) */
export type WriteAt = (at: number, bytes: Uint8Array, last: boolean) => Promise<void>;

/**
 * Copies the value a window at a time: each window is written before the next is read, and the
 * last write (empty, at the end) ends the file. A value whose size is known stops at it; one whose
 * size isn't, at its first short window. `first` is a window already read (the one the name came
 * from), written first and not read again. The bytes written
 */
export async function copyInChunks(
  read: ReadWindow,
  write: WriteAt,
  size: number | null,
  first: Uint8Array | null = null,
  chunk = SAVE_CHUNK,
  cancelled: () => boolean = () => false
): Promise<number> {
  let at = 0;
  let pending = first;
  for (;;) {
    if (cancelled()) throw new SaveCancelled();
    const want = size === null ? chunk : Math.min(chunk, size - at);
    if (want <= 0) break;
    // The first window was read `chunk` long, so it stands for a read of `want`
    const bytes = pending ? pending.subarray(0, want) : await read(at, want);
    pending = null;
    if (bytes.length > 0) await write(at, bytes, false);
    at += bytes.length;
    if (bytes.length < want) break;
  }
  await write(at, new Uint8Array(0), true);
  return at;
}

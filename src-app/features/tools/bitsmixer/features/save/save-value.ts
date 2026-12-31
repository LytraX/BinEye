/**
 * Save the data as a file… on a monitor (UI.md, "Saving a monitor's data"): the value wired into
 * the monitor, as bytes, into a file the user chooses, through the same save paths as an embedded
 * source's entry (links.ts, `saveBytesAs`). The engine writes the value into the file itself, a
 * stretch at a time as the page asks, so it's never held whole and none of it crosses to the page.
 *
 * Its suggested name is the monitor's name, else the name of the node upstream, with an extension
 * from the bytes' type (`save-name.ts`).
 */

/** The first window's bytes, the shortest stretch's, and a piece's of a text the page writes */
export const SAVE_CHUNK = 1024 * 1024;
/** Why Save the data as a file… is greyed, or null when it isn't */
export type SaveBlocked = 'noValue' | 'failed' | 'cancelled' | 'covered' | null;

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

/** A failure whose message is already in the user's words: it's shown as it is */
export class SaidError extends Error {}

/** The longest stretch the engine is asked to write in one step */
const MAX_STRETCH = 16 * SAVE_CHUNK;
/** A step quicker than this is followed by a longer one, a step slower than `SLOW_MS` by a shorter */
const QUICK_MS = 100;
const SLOW_MS = 400;

/**
 * The engine's write of a stretch at its offset: how much there was, less than asked at the value's
 * end. `last` ends the file (it's flushed)
 */
export type WriteStretch = (at: number, length: number, last: boolean) => Promise<number>;

/**
 * Has the value written a stretch at a time, each before the next is asked, and the file ended by a
 * last, empty one. A value whose size is known stops at it; one whose size isn't, at its first
 * short stretch. The stretches grow while they are quick, so the steps between them cost little,
 * and stay short on a slow value, so the progress moves. The bytes written
 */
export async function writeInStretches(
  write: WriteStretch,
  size: number | null,
  wrote: (written: number) => void = () => undefined,
  now: () => number = () => performance.now()
): Promise<number> {
  let at = 0;
  let length = SAVE_CHUNK;
  for (;;) {
    const want = size === null ? length : Math.min(length, size - at);
    if (want <= 0) break;
    const started = now();
    const written = await write(at, want, false);
    at += written;
    wrote(at);
    if (written < want) break;
    const took = now() - started;
    if (took < QUICK_MS) length = Math.min(length * 2, MAX_STRETCH);
    else if (took > SLOW_MS) length = Math.max(length / 2, SAVE_CHUNK);
  }
  await write(at, 0, true);
  return at;
}

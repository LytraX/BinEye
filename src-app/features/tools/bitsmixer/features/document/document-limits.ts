/**
 * When the document writes its working copy, and the sizes that change how it does.
 */

/** Changes are written to the working copy this long after the last one */
export const PERSIST_DELAY_MS = 300;
/** Give successive viewport gestures time to settle before appending another manifest. */
export const VIEW_PERSIST_DELAY_MS = 1000;
/** VS Code: a closed editor's folder is swept this long after it closed (its worker's locks go) */
export const SWEEP_DELAY_MS = 3000;
/**
 * The web's Save As waits this long for the copy it saves before it asks for the file: a browser
 * empties the file that is chosen, so a copy that can't be made is better known first. Not longer,
 * as the picker opens only a few seconds after the press
 */
export const SAVE_COPY_WAIT_MS = 1500;
/** A save that runs longer than this shows its progress */
export const SHOW_PROGRESS_MS = 1000;
/** Above this, VS Code's copy of a document's file shows its progress */
export const LONG_SAVE_BYTES = 256 * 1024 * 1024;
/** A container whose dead space passes either is compacted (5.2) */
export const DEAD_RATIO = 0.25;
export const DEAD_MAX = 256 * 1024 * 1024;
/**
 * A Save appends whatever the share is up to here: in a small document each manifest is more than the
 * ratio, and writing the file anew takes the disk's flushes several times as long
 */
export const DEAD_MIN = 64 * 1024;

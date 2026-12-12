/**
 * When the document writes its working copy, and the sizes that change how it does.
 */

/** Changes are written to the working copy this long after the last one */
export const PERSIST_DELAY_MS = 300;
/** Give successive viewport gestures time to settle before appending another manifest. */
export const VIEW_PERSIST_DELAY_MS = 1000;
/** VS Code: a closed editor's folder is swept this long after it closed (its worker's locks go) */
export const SWEEP_DELAY_MS = 3000;
/** Above this, the web's Save says it takes a while and shows its progress (5.4) */
export const LONG_SAVE_BYTES = 256 * 1024 * 1024;
/** A container whose dead space passes either is compacted (5.2) */
export const DEAD_RATIO = 0.25;
export const DEAD_MAX = 256 * 1024 * 1024;

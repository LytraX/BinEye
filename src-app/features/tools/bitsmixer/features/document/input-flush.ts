/**
 * The Input editors' edits that the document asks for before it reads the sources.
 */

/**
 * The Input editors' commits that wait on their delay: made before the document reads the
 * sources, so a fold or a save never leaves an edit behind (use-input-bytes registers them)
 */
const inputFlushers = new Map<() => void, () => boolean>();

/** `waits`: whether there is something to commit now */
export function onInputFlush(fn: () => void, waits: () => boolean): () => void {
  inputFlushers.set(fn, waits);
  return () => {
    inputFlushers.delete(fn);
  };
}

export function flushInputs(): void {
  for (const fn of [...inputFlushers.keys()]) fn();
}

/** Whether an edit waits to be committed. Commits nothing */
export const inputsWait = (): boolean => [...inputFlushers.values()].some(waits => waits());

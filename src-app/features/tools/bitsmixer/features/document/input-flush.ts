/**
 * The Input editors' edits that the document asks for before it reads the sources.
 */

/**
 * The Input editors' commits that wait on their delay: made before the document reads the
 * sources, so a fold or a save never leaves an edit behind (use-input-bytes registers them)
 */
const inputFlushers = new Set<() => void>();

export function onInputFlush(fn: () => void): () => void {
  inputFlushers.add(fn);
  return () => {
    inputFlushers.delete(fn);
  };
}

export function flushInputs(): void {
  for (const fn of [...inputFlushers]) fn();
}

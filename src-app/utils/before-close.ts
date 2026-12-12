type Flusher = () => void | Promise<void>;

const flushers = new Set<Flusher>();

/** Register work the desktop host waits for, subject to its window close timeout. */
export function registerBeforeClose(flush: Flusher): () => void {
  if (!window.bineye) return () => undefined;
  flushers.add(flush);
  window.bineye.beforeClose = async () => {
    await Promise.all(
      [...flushers].map(async run => {
        try {
          await run();
        } catch (error) {
          console.error('BinEye: a window close flush failed', error);
        }
      })
    );
  };
  return () => flushers.delete(flush);
}

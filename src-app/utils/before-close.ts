type Flusher = () => void | Promise<void>;

/** Each with whether work of its own is under way now that has to end first, however long it takes */
const flushers = new Map<Flusher, () => boolean>();

export interface Leave {
  /** What the user is asked before the window closes, if anything; it gives false to stay open */
  question: () => (() => Promise<boolean>) | null;
  /** The window closes: the last of its writes */
  last: () => void | Promise<void>;
}
let leave: Leave | null = null;
/** The question that's open, and what it gives */
let asked: Promise<boolean> | null = null;

async function flushAll(): Promise<void> {
  await Promise.all(
    [...flushers.keys()].map(async run => {
      try {
        await run();
      } catch (error) {
        console.error('BinEye: a window close flush failed', error);
      }
    })
  );
}

async function close(): Promise<boolean> {
  const look = () => {
    const question = leave?.question() ?? null;
    if (question) void window.closeAsks?.();
    return question;
  };
  // Before the flush, which may take longer than the host waits for a page that says nothing
  const early = look();
  // The host waits then, as for a question: the page's Cancel is still there
  const working = [...flushers.values()].some(isWorking => isWorking());
  if (working && !early) void window.closeAsks?.();
  await flushAll();
  // What another window wrote meanwhile may leave no place for a document here, and a save that
  // ended may leave nothing to ask
  let question = working ? look() : (early ?? look());
  while (question) {
    if (!(await question())) return false;
    await flushAll();
    // An agent may have changed a document while the user chose its file
    question = look();
  }
  await leave?.last();
  return true;
}

function beforeClose(): Promise<boolean> {
  // Asked to close once more: the host waits on while the page answers that it still asks
  if (asked) void window.closeAsks?.();
  asked ??= close().finally(() => (asked = null));
  return asked;
}

/**
 * Register work the desktop host waits for, subject to its window close timeout: with no limit while
 * `isWorking` says that something under way, as a long save, has to end before it
 */
export function registerBeforeClose(flush: Flusher, isWorking = () => false): () => void {
  if (!window.bineye) return () => undefined;
  flushers.set(flush, isWorking);
  window.bineye.beforeClose = beforeClose;
  return () => flushers.delete(flush);
}

export function askBeforeClose(how: Leave): () => void {
  leave = how;
  window.bineye.beforeClose = beforeClose;
  return () => void (leave === how && (leave = null));
}

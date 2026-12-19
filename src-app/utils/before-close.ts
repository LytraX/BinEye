type Flusher = () => void | Promise<void>;

const flushers = new Set<Flusher>();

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
    [...flushers].map(async run => {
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
  await flushAll();
  // What another window wrote meanwhile may leave no place for a document here
  let question = early ?? look();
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

/** Register work the desktop host waits for, subject to its window close timeout. */
export function registerBeforeClose(flush: Flusher): () => void {
  if (!window.bineye) return () => undefined;
  flushers.add(flush);
  window.bineye.beforeClose = beforeClose;
  return () => flushers.delete(flush);
}

export function askBeforeClose(how: Leave): () => void {
  leave = how;
  window.bineye.beforeClose = beforeClose;
  return () => void (leave === how && (leave = null));
}

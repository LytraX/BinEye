/**
 * One debounce per key: a call runs `wait` ms after the last call with the same key, so calls with
 * different keys don't cancel each other (each row's scroll position is saved, B18).
 */
export interface KeyedDebounce {
  /** Run `run` `wait` ms from now, replacing what is pending for `key` */
  schedule: (key: string, run: () => void) => void;
  /** Run everything pending now */
  flush: () => void;
  /** Drop everything pending */
  cancel: () => void;
  /** Whether something is pending for `key` (any key when absent) */
  isPending: (key?: string) => boolean;
}

export function createKeyedDebounce(wait: number): KeyedDebounce {
  const pending = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>();

  const runKey = (key: string) => {
    const entry = pending.get(key);
    if (entry) {
      pending.delete(key);
      clearTimeout(entry.timer);
      entry.run();
    }
  };

  return {
    schedule(key, run) {
      const entry = pending.get(key);
      if (entry) {
        clearTimeout(entry.timer);
      }
      pending.set(key, { timer: setTimeout(() => runKey(key), wait), run });
    },
    flush() {
      for (const key of [...pending.keys()]) {
        runKey(key);
      }
    },
    cancel() {
      pending.forEach(({ timer }) => clearTimeout(timer));
      pending.clear();
    },
    isPending(key) {
      return key === undefined ? pending.size > 0 : pending.has(key);
    },
  };
}

/**
 * Reads of one value a piece at a time, for a save or a copy that must hold that value whole:
 * the value is known by its key (`value-keys.ts`), and one that changes between two pieces ends
 * the reading with `SaveValueChanged`.
 *
 * The keys change only when a sync ends, while a piece asked after an edit reached the engine is
 * already the new value's. So a piece counts only when no edit was in flight while it was read
 * (the client's generation unchanged and synced); otherwise the reading waits for the sync,
 * compares the keys and reads the piece again. A piece an edit ended (`stale`) is the same case: the
 * edit may be undone by the time it's synced.
 */
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { SaveValueChanged } from './save-value';

/** A piece read or written again after the engine restarted, or the first read after an edit */
const RETRIES = 20;
const RETRY_MS = 50;

/**
 * Resolves once no edit is in flight: the engine's graph is the one the last sync took the keys
 * from (the store's `synced` is the client's generation). A stop rejects it with its reason
 */
function settled(client: BmClient, signal?: AbortSignal): Promise<void> {
  const done = () => client.generation === useEngineStore.getState().synced;
  if (done()) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(signal.reason as Error);
  return new Promise((resolve, reject) => {
    const stopped = () => {
      off();
      reject(signal?.reason as Error);
    };
    const unsubscribe = useEngineStore.subscribe(() => {
      if (!done()) return;
      off();
      resolve();
    });
    function off() {
      unsubscribe();
      signal?.removeEventListener('abort', stopped);
    }
    signal?.addEventListener('abort', stopped, { once: true });
  });
}

const gone = (e: unknown) => e instanceof BmError && e.code === 'engine-gone';
const stale = (e: unknown) => e instanceof BmError && e.code === 'stale';
const pause = () => new Promise(resolve => setTimeout(resolve, RETRY_MS));

/** The engine stopped at the same work again: this may be what it stopped at */
const failing = () => useEngineStore.getState().problem?.kind === 'failing';

/** A read or write of a piece, again after an engine restart, as monitors do */
export async function retrying<T>(work: () => Promise<T>): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await work();
    } catch (e) {
      if (!gone(e) || failing() || n >= RETRIES) throw e;
      await pause();
    }
  }
}

export interface SteadyReads {
  /** The first piece: read again after an edit, as nothing of the value is used yet */
  first<T>(read: () => Promise<T>): Promise<T>;
  /** A piece of the value the first was read from, or the one `key` named */
  next<T>(read: () => Promise<T>): Promise<T>;
  /** Throws once the value is another */
  same(): void;
}

/** `key`: the value's, where part of it was read before; else `first` takes it */
export function steadyReads(
  client: BmClient,
  keyNow: () => string | undefined,
  o: { key?: string; signal?: AbortSignal } = {}
): SteadyReads {
  let key = o.key;
  const same = () => {
    if (keyNow() !== key) throw new SaveValueChanged();
  };
  /** What was read with no edit in flight from its ask to its answer, or null */
  const settledRead = async <T>(read: () => Promise<T>): Promise<{ got: T } | null> => {
    const asked = client.generation;
    const got = await retrying(read);
    return client.generation === asked && asked === useEngineStore.getState().synced
      ? { got }
      : null;
  };
  return {
    same,
    async first(read) {
      await settled(client, o.signal);
      key = keyNow();
      for (let n = 0; ; n++) {
        try {
          const piece = await settledRead(read);
          if (piece && keyNow() === key) return piece.got;
        } catch (e) {
          if (!stale(e) || n >= RETRIES) throw e;
        }
        if (n >= RETRIES) throw new SaveValueChanged();
        await pause();
        await settled(client, o.signal);
        key = keyNow();
      }
    },
    async next(read) {
      for (let ended = 0; ; ) {
        try {
          const piece = await settledRead(read);
          same();
          if (piece) return piece.got;
        } catch (e) {
          if (!stale(e)) throw e;
          if (++ended > RETRIES) throw new SaveValueChanged();
          // The page may hear of the edit only after the piece it ended
          await pause();
        }
        await settled(client, o.signal);
        same();
      }
    },
  };
}

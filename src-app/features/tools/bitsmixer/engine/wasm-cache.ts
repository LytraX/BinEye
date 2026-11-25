/**
 * The web's copy of the engine's `.wasm` (task 148 fix 1; HOST.md, "Web and PWA"). The offline
 * worker doesn't precache it, so a visit that never opens BitsMixer never downloads it. BitsMixer's
 * first start downloads it once and keeps it here; later starts, offline ones too, read it from
 * here. Its name is hashed, so a copy is never stale: only the current build's is kept.
 *
 * The page keeps it, not a runtime rule in the worker: a first visit's page isn't the worker's
 * (no clientsClaim), so a rule would never see BitsMixer's first fetch.
 */
import { ENGINE_CACHE } from '@shared/engine-cache';

export interface WasmCacheEnv {
  /** The page's CacheStorage, or undefined where there's none */
  caches?: Pick<CacheStorage, 'open' | 'match'>;
  /** navigator.onLine: false only when the browser knows it's offline */
  onLine?: boolean;
}

function pageEnv(): WasmCacheEnv {
  return {
    caches: typeof caches === 'undefined' ? undefined : caches,
    onLine: typeof navigator === 'undefined' ? undefined : navigator.onLine,
  };
}

/** The kept copy of this build's `.wasm`, or null */
export async function cachedWasm(url: string, env = pageEnv()): Promise<Response | null> {
  if (!env.caches) return null;
  try {
    return (await env.caches.match(url, { cacheName: ENGINE_CACHE })) ?? null;
  } catch {
    return null;
  }
}

/** Keeps this build's `.wasm` (bytes already checked to be WebAssembly) and drops other builds' */
export async function keepWasm(url: string, bytes: ArrayBuffer, env = pageEnv()): Promise<void> {
  if (!env.caches) return;
  try {
    const cache = await env.caches.open(ENGINE_CACHE);
    await cache.put(
      url,
      new Response(bytes, {
        headers: { 'Content-Type': 'application/wasm', 'Content-Length': String(bytes.byteLength) },
      })
    );
    for (const key of await cache.keys()) {
      if (key.url !== url) await cache.delete(key);
    }
  } catch {
    // No room, or no storage (a private window): the next start downloads it again
  }
}

/** Drops a kept copy that isn't WebAssembly after all */
export async function dropWasm(url: string, env = pageEnv()): Promise<void> {
  if (!env.caches) return;
  try {
    await (await env.caches.open(ENGINE_CACHE)).delete(url);
  } catch {
    // Nothing to drop
  }
}

/**
 * Whether a `.wasm` fetch that failed is the browser being offline with no copy kept: BitsMixer
 * then needs one start online first, and the start's loader says so. Told from the browser's own
 * state and the cache, never from a timeout; any other failure is the network's (retried)
 */
export async function offlineWithoutWasm(url: string, env = pageEnv()): Promise<boolean> {
  if (env.onLine !== false) return false;
  return (await cachedWasm(url, env)) === null;
}

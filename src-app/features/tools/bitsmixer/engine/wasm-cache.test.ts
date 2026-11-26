/**
 * @jest-environment node
 *
 * The web's kept copy of the engine's .wasm (task 148 fix 1; HOST.md, "Web and PWA"): the rule for
 * the offline words (offline and nothing kept; online; kept), and the copy kept with other builds'
 * dropped. CacheStorage is a small fake (Node has none); Node's own Response.
 */
import { ENGINE_CACHE } from '@shared/tools/bitsmixer/web/engine-cache';
import {
  cachedWasm,
  dropWasm,
  keepWasm,
  offlineWithoutWasm,
  type WasmCacheEnv,
} from './wasm-cache';

const URL_A = 'https://bineye.test/assets/bm-engine-worker-A.wasm';
const URL_B = 'https://bineye.test/assets/bm-engine-worker-B.wasm';

/** A stored response: only what the code reads */
interface Stored {
  bytes: ArrayBuffer;
  type: string | null;
}

function fakeCaches() {
  const stores = new Map<string, Map<string, Stored>>();
  const open = (name: string) => {
    let store = stores.get(name);
    if (!store) stores.set(name, (store = new Map()));
    const s = store;
    return {
      put: async (url: string, res: Response) => {
        s.set(url, { bytes: await res.arrayBuffer(), type: res.headers.get('Content-Type') });
      },
      keys: () => Promise.resolve([...s.keys()].map(url => ({ url }))),
      delete: (key: string | { url: string }) =>
        Promise.resolve(s.delete(typeof key === 'string' ? key : key.url)),
      match: (url: string) => Promise.resolve(s.get(url)),
    };
  };
  const caches = {
    open: (name: string) => Promise.resolve(open(name)),
    match: (url: string, opts?: { cacheName?: string }) => {
      const names = opts?.cacheName ? [opts.cacheName] : [...stores.keys()];
      return Promise.resolve(names.map(n => stores.get(n)?.get(url)).find(Boolean));
    },
  };
  return { caches: caches as unknown as CacheStorage, stores };
}

const wasm = (n: number) => new Uint8Array([0, 0x61, 0x73, 0x6d, n]).buffer;

describe('the offline words’ rule', () => {
  it('offline and nothing kept: BitsMixer needs one start online', async () => {
    const { caches } = fakeCaches();
    expect(await offlineWithoutWasm(URL_A, { caches, onLine: false })).toBe(true);
    // No CacheStorage at all is nothing kept too
    expect(await offlineWithoutWasm(URL_A, { onLine: false })).toBe(true);
  });

  it('online: never the offline words (the network failed: retried)', async () => {
    const { caches } = fakeCaches();
    expect(await offlineWithoutWasm(URL_A, { caches, onLine: true })).toBe(false);
    // A browser that doesn't say is taken as online
    expect(await offlineWithoutWasm(URL_A, { caches })).toBe(false);
  });

  it('offline with this build’s copy kept: not the offline words', async () => {
    const env: WasmCacheEnv = { ...fakeCaches(), onLine: false };
    await keepWasm(URL_A, wasm(1), env);
    expect(await offlineWithoutWasm(URL_A, env)).toBe(false);
    // Another build's copy isn't this build's: the words
    expect(await offlineWithoutWasm(URL_B, env)).toBe(true);
  });

  it('a cache that throws counts as nothing kept', async () => {
    const caches = {
      match: () => Promise.reject(new Error('SecurityError')),
      open: () => Promise.reject(new Error('SecurityError')),
    } as unknown as CacheStorage;
    expect(await offlineWithoutWasm(URL_A, { caches, onLine: false })).toBe(true);
    await expect(keepWasm(URL_A, wasm(1), { caches })).resolves.toBeUndefined();
  });
});

describe('the kept copy', () => {
  it('keeps this build’s .wasm in its own cache and drops other builds’', async () => {
    const { caches, stores } = fakeCaches();
    await keepWasm(URL_A, wasm(1), { caches });
    await keepWasm(URL_B, wasm(2), { caches });
    const store = stores.get(ENGINE_CACHE);
    expect([...(store?.keys() ?? [])]).toEqual([URL_B]);
    expect(store?.get(URL_B)?.type).toBe('application/wasm');
    expect(new Uint8Array(store?.get(URL_B)?.bytes ?? new ArrayBuffer(0))[4]).toBe(2);
    expect(await cachedWasm(URL_B, { caches })).not.toBeNull();
    expect(await cachedWasm(URL_A, { caches })).toBeNull();
  });

  it('reads only its own cache (not the precache’s copy of an older worker)', async () => {
    const { caches } = fakeCaches();
    const precache = await caches.open('workbox-precache-v2-https://bineye.test/');
    await precache.put(URL_A, new Response(wasm(1)));
    expect(await cachedWasm(URL_A, { caches })).toBeNull();
  });

  it('drops a copy on request (one that isn’t WebAssembly after all)', async () => {
    const { caches } = fakeCaches();
    await keepWasm(URL_A, wasm(1), { caches });
    await dropWasm(URL_A, { caches });
    expect(await cachedWasm(URL_A, { caches })).toBeNull();
  });
});

// Imported by sw.js (vite.config.ts, workbox.importScripts). Replaces a 1.5.x service worker of
// bineye.lytrax.io (Oct 2025) without waiting for every tab to close.
//
// Those workers serve their own precached app and show no update notice, so a new worker waiting
// behind one would leave its users on 1.5.x until they closed every tab. Every worker since 2.0
// leaves a marker cache when it activates; an active worker without that marker is a 1.5.x one,
// and the new worker then activates at once. Its pages are the 1.5.x app from the old worker's
// precache, so activating is not enough: the handoff is remembered in a flag cache (a worker can
// restart between its install and its activate), and the active worker claims the open pages and
// reloads them onto the new app. A 1.5.x page writes its state synchronously to localStorage
// (zustand `persist`), so the reload loses nothing. Otherwise the new worker waits for the app's
// Reload (src-app/services/service-worker.tsx); that normal update path never takes this branch.
// Activation also deletes the 1.5.x `pages` runtime cache; the precache removes the old entries
// itself (cleanupOutdatedCaches and its own activate).
//
// No reload loop: the flag is consumed by this first activation, and every worker since 2.0 finds
// the marker cache at install and never sets the flag again.
//
// BitsMixer's engine .wasm (task 148 fix 1): the precache leaves it out, and the page keeps a copy
// in ENGINE_CACHE at BitsMixer's first start (src-app/features/tools/bitsmixer/engine/
// wasm-cache.ts). At an update, this worker's install fetches the new build's .wasm only when that
// cache holds another build's, so whoever used BitsMixer keeps it offline after the Reload and
// nobody else downloads it; a failed fetch doesn't fail the install (BitsMixer then downloads it at
// its next start). The activation removes every other build's copy. vite.config.ts writes the
// cache's name and the .wasm's path into the two tokens below (`bineye-sw-engine`).

/* global self, caches, fetch, URL */

const MARKER_CACHE = 'bineye-worker-2';
const HANDOFF_CACHE = 'bineye-handoff';
const ENGINE_CACHE = '__BINEYE_ENGINE_CACHE__';
// The .wasm's path from the app's root, or null in a build without the engine
const ENGINE_WASM = '__BINEYE_ENGINE_WASM__';

/** This build's .wasm's URL, or null */
function engineWasmUrl() {
  return typeof ENGINE_WASM === 'string' && !ENGINE_WASM.startsWith('__')
    ? new URL(ENGINE_WASM, self.registration.scope).href
    : null;
}

/** Whether a response's body starts with WebAssembly's magic number (a clone is read) */
async function isWasmResponse(res) {
  if (!res.ok) return false;
  const bytes = new Uint8Array(await res.clone().arrayBuffer());
  return bytes[0] === 0 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
}

/** At an update: the new build's .wasm, for a user who has an older build's kept */
async function refreshEngine() {
  try {
    const url = engineWasmUrl();
    if (!url || !(await caches.has(ENGINE_CACHE))) return;
    const cache = await caches.open(ENGINE_CACHE);
    const keys = await cache.keys();
    if (keys.length === 0 || keys.some(k => k.url === url)) return;
    const res = await fetch(url);
    if (await isWasmResponse(res)) await cache.put(url, res);
  } catch {
    // Offline, or the server failed: BitsMixer downloads it at its next start
  }
}

/** At activation: only this build's .wasm stays */
async function trimEngine() {
  try {
    if (!(await caches.has(ENGINE_CACHE))) return;
    const url = engineWasmUrl();
    const cache = await caches.open(ENGINE_CACHE);
    for (const key of await cache.keys()) {
      if (key.url !== url) await cache.delete(key);
    }
  } catch {
    // Left for the next activation
  }
}

self.addEventListener('install', event => {
  event.waitUntil(refreshEngine());
});

self.addEventListener('activate', event => {
  event.waitUntil(trimEngine());
});

self.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      if (self.registration.active && !(await caches.has(MARKER_CACHE))) {
        await caches.open(HANDOFF_CACHE);
        await self.skipWaiting();
      }
    })()
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      const handoff = await caches.has(HANDOFF_CACHE);
      await Promise.all([
        handoff ? caches.delete(HANDOFF_CACHE) : undefined,
        caches.delete('pages'),
        caches.open(MARKER_CACHE),
      ]);

      if (!handoff) {
        return;
      }

      // Take the open 1.5.x pages and reload them onto this worker; `navigate` to the same url
      // is a reload. The navigations are not awaited: the reloaded pages fetch through this
      // worker, and its activate must finish first (awaiting them here deadlocks the
      // activation behind the reloads it starts). A client gone by now rejects: ignore it.
      await self.clients.claim();
      const windows = await self.clients.matchAll({ type: 'window' });
      windows.forEach(client => {
        client.navigate(client.url).catch(() => undefined);
      });
    })()
  );
});

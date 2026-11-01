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

/* global self, caches */

const MARKER_CACHE = 'bineye-worker-2';
const HANDOFF_CACHE = 'bineye-handoff';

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

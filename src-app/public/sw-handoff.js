// Imported by sw.js (vite.config.ts, workbox.importScripts). Replaces a 1.5.x service worker of
// bineye.lytrax.io (Oct 2025) without waiting for every tab to close.
//
// Those workers serve their own precached app and show no update notice, so a new worker waiting
// behind one would leave its users on 1.5.x until they closed every tab. Every worker since 2.0
// leaves a marker cache when it activates; an active worker without that marker is a 1.5.x one,
// and the new worker then activates at once (the open 1.5.x tab gets the new app on its next
// load). Otherwise the new worker waits for the app's Reload (src-app/services/service-worker.tsx).
// Activation also deletes the 1.5.x `pages` runtime cache; the precache removes the old entries
// itself (cleanupOutdatedCaches and its own activate).

/* global self, caches */

const MARKER_CACHE = 'bineye-worker-2';

self.addEventListener('install', event => {
  event.waitUntil(
    (async () => {
      if (self.registration.active && !(await caches.has(MARKER_CACHE))) {
        await self.skipWaiting();
      }
    })()
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([caches.delete('pages'), caches.open(MARKER_CACHE)]));
});

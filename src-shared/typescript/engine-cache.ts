/**
 * The web's copy of BitsMixer's engine `.wasm`, kept for offline use (task 148 fix 1;
 * docs/en/architecture/HOST.md, "Web and PWA"). The service worker's precache leaves the `.wasm`
 * out: the page keeps a copy in this cache at BitsMixer's first start, and reads it from here
 * after that. The worker only refreshes it at an update and removes older copies
 * (`src-app/public/sw-handoff.js`, which gets this name from vite.config.ts).
 *
 * Plain values only: vite.config.ts imports this file.
 */
export const ENGINE_CACHE = 'bineye-engine';

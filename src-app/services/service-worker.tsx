/**
 * The service worker, on the web host only (the site and the installed PWA): it precaches the
 * whole app, so the app starts and works offline. Never in the desktop app (it serves the same
 * build from localhost; a worker there would keep serving an old app after a desktop update) or in
 * VS Code (the extension's build has no worker).
 *
 * Updates: a new deploy's worker installs in the background and waits. The app then shows "a new
 * version is available" with Reload; Reload writes the session, activates the waiting worker, and
 * every tab of the app reloads on the new version. Closing every tab of the app applies it too.
 * The worker (`sw.js`, built by vite-plugin-pwa) is set up in `vite.config.ts`.
 * Spec: docs/en/architecture/HOST.md#web-and-pwa.
 */
import i18n from 'i18next';
import Button from '@mui/joy/Button';
import { showSnack } from '@shared/ui/snack';
import { flushSession } from '@/words/stores/persistence';
import { isCppBackend, isVSCode } from '@utils/system';
import pkg from '@root/package.json';

/** How often an open app checks for a new deploy (also when it's shown again) */
const UPDATE_CHECK_INTERVAL = 60 * 60 * 1000;

/**
 * The desktop host sets `window.bineye` in an init script, before the app's scripts run, so
 * `isCppBackend` is known here. The VS Code build (`--mode vscode`) drops this code entirely.
 */
export const serviceWorkerEnabled =
  import.meta.env.PROD &&
  import.meta.env.MODE !== 'vscode' &&
  !isCppBackend &&
  !isVSCode &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator;

export function registerServiceWorker(): void {
  if (!serviceWorkerEnabled) return;

  if (document.readyState === 'complete') {
    void register();
  } else {
    window.addEventListener('load', () => void register(), { once: true });
  }
}

async function register(): Promise<void> {
  let registration: ServiceWorkerRegistration;
  try {
    // updateViaCache 'none': the update check never takes sw.js or sw-handoff.js from the HTTP
    // cache (Cloudflare gives .js files a 4 hour max-age, whatever the server says)
    registration = await navigator.serviceWorker.register('./sw.js', {
      scope: './',
      updateViaCache: 'none',
    });
  } catch {
    return;
  }

  // A new worker is only an update when a worker already controls the page (not the first visit)
  const offerWhenInstalled = (worker: ServiceWorker | null) => {
    if (!worker) return;
    if (worker.state === 'installed') {
      if (navigator.serviceWorker.controller) offerUpdate(worker);
      return;
    }
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(worker);
    });
  };

  offerWhenInstalled(registration.waiting ?? registration.installing);
  registration.addEventListener('updatefound', () => offerWhenInstalled(registration.installing));

  const check = () => void registration.update().catch(() => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, UPDATE_CHECK_INTERVAL);
}

let offered: ServiceWorker | null = null;
let reloading = false;

function offerUpdate(worker: ServiceWorker): void {
  if (offered === worker) return;
  offered = worker;

  showSnack(i18n.t('messages.update.available', { tool: pkg.displayName }), {
    variant: 'info',
    persist: true,
    preventDuplicate: true,
    action: () => (
      <Button size="sm" variant="solid" onClick={() => void applyUpdate(worker)}>
        {i18n.t('messages.update.reload')}
      </Button>
    ),
  });
}

async function applyUpdate(worker: ServiceWorker): Promise<void> {
  await flushSession();
  worker.postMessage({ type: 'SKIP_WAITING' });
}

// The waiting worker took over (from this tab's Reload or another tab's): reload on the new version.
// Every tab writes its session when it's hidden or closed, as on any reload
if (serviceWorkerEnabled) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // The first visit's worker claims nothing (no clientsClaim), so this is always an update
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
}

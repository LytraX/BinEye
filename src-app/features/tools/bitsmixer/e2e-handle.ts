/**
 * The handle the browser and desktop checks drive BitsMixer through (task 111's scripts): the
 * stores, the runtime and the client, on `window.__bitsmixer`. Only in a dev build, or when
 * `localStorage['bineye.e2e']` is `1` (a test profile sets it), never for users otherwise.
 */
import { useSheetStore } from './store/sheet-store';
import { useEngineStore } from './store/engine-store';
import { runtime } from './engine/runtime';
import { engineClient, engineTransport } from './engine/engine-client';

function wanted(): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return localStorage.getItem('bineye.e2e') === '1';
  } catch {
    return false;
  }
}

export function installE2eHandle(): void {
  if (!wanted()) return;
  (window as unknown as { __bitsmixer: unknown }).__bitsmixer = {
    useSheetStore,
    useEngineStore,
    runtime,
    engineClient,
    engineTransport,
  };
}

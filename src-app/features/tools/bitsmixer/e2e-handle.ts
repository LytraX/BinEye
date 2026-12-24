/**
 * The handle the browser and desktop checks drive BitsMixer through (their scripts'): the
 * stores, the runtime, the client and the document, VS Code's pick and the private
 * file system's folders, the sheets and the drafts, on `window.__bitsmixer`. Only in a dev build,
 * or when `localStorage['bineye.e2e']` is `1` (a test profile sets it), never for users otherwise.
 */
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useParamDrafts } from '@/bitsmixer/stores/param-drafts';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { runtime } from '@/bitsmixer/engine/runtime';
import { engineClient, engineTransport } from '@/bitsmixer/engine/engine-client';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { documents } from '@/bitsmixer/features/document/document';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { openRequest } from '@/bitsmixer/features/document/open';
import { openFileInto } from '@/bitsmixer/engine/files';
import { setTyped } from '@/bitsmixer/features/input-editor/set-typed';
import * as links from '@/bitsmixer/features/document/links';
import { pickVscodeFile } from '@/bitsmixer/features/document/vscode-pick';
import * as webStorage from '@/bitsmixer/features/document/web-storage';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useCheckResults } from '@/bitsmixer/stores/check-results';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { createLibrary, getLibrary } from '@/bitsmixer/features/library';
import { hashChain } from '@shared/format/bitsmixer';
import { persistAnswerOf } from '@/bitsmixer/features/library/web-library';
import { useOpenChain } from '@/bitsmixer/stores/open-chain';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useLibraryStore } from '@/bitsmixer/stores/library-store';
import { sharedReadCounts } from '@/bitsmixer/engine/shared-reads';
import { sidebarTabs, windowTabs } from '@/bitsmixer/features/sidebar/sidebar';

function wanted(): boolean {
  if (import.meta.env.DEV) return true;
  try {
    return localStorage.getItem('bineye.e2e') === '1';
  } catch {
    return false;
  }
}

export function installE2eHandle(): void {
  // The chain library's proofs: compiled in only for the dev server or a probe mode's build
  // (probe-mode.ts), so a production build has none of it
  if (import.meta.env.DEV || __BM_LIBRARY_PROBE__)
    (window as unknown as { __bmLibrary: unknown }).__bmLibrary = {
      get: getLibrary,
      fresh: createLibrary,
      persistAnswerOf,
      hashChain,
    };
  if (!wanted()) return;
  (window as unknown as { __bitsmixer: unknown }).__bitsmixer = {
    useSheetStore,
    useSheetsStore,
    useParamDrafts,
    useEngineStore,
    runtime,
    engineClient,
    engineTransport,
    useSourceStore,
    documents,
    useDocStore,
    openRequest,
    openFileInto,
    setTyped,
    links,
    pickVscodeFile,
    webStorage,
    useHighlight,
    // The Check monitor's results
    useCheckResults,
    // The canvas's settings (Insert converters on wires)
    useBmSettings,
    // A chain's definition opened, and the document's chain versions
    useOpenChain,
    useChainsStore,
    // The library's entries as the page read them last (the marks come from them)
    useLibraryStore,
    // What the views asked of the engine and what reached it; the sidebar's tabs
    // and its window's
    sharedReadCounts,
    sidebarTabs,
    windowTabs,
    // A page's own state of its views (a Text view's item and encoding)
    usePinDrafts,
  };
}

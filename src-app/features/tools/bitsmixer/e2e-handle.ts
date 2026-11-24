/**
 * The handle the browser and desktop checks drive BitsMixer through (task 111's scripts): the
 * stores, the runtime, the client and the document (task 112), VS Code's pick and the private
 * file system's folders (task 113), the sheets and the drafts (task 119), on `window.__bitsmixer`. Only in a dev build, or when
 * `localStorage['bineye.e2e']` is `1` (a test profile sets it), never for users otherwise.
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
import { setTyped } from '@/bitsmixer/features/nodes/input-node';
import * as links from '@/bitsmixer/features/document/links';
import { pickVscodeFile } from '@/bitsmixer/features/document/vscode-pick';
import * as webStorage from '@/bitsmixer/features/document/web-storage';
import { useHighlight } from '@/bitsmixer/stores/highlight';
import { useCheckResults } from '@/bitsmixer/stores/check-results';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';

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
    // The Check monitor's results (task 134)
    useCheckResults,
    // The canvas's settings (task 136: Insert converters on wires)
    useBmSettings,
  };
}

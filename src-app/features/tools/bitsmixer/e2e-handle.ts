/**
 * The handle the browser and desktop checks drive BitsMixer through (task 111's scripts): the
 * stores, the runtime, the client and the document (task 112), VS Code's pick and the private
 * file system's folders (task 113), on `window.__bitsmixer`. Only in a dev build, or when
 * `localStorage['bineye.e2e']` is `1` (a test profile sets it), never for users otherwise.
 */
import { useSheetStore } from './store/sheet-store';
import { useEngineStore } from './store/engine-store';
import { runtime } from './engine/runtime';
import { engineClient, engineTransport } from './engine/engine-client';
import { useSourceStore } from './store/source-store';
import { documents } from './document/document';
import { useDocStore } from './document/doc-store';
import { openRequest } from './document/open';
import { openFileInto } from './engine/files';
import { setTyped } from './nodes/input-node';
import * as links from './document/links';
import { pickVscodeFile } from './document/vscode-pick';
import * as webStorage from './document/web-storage';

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
    useSourceStore,
    documents,
    useDocStore,
    openRequest,
    openFileInto,
    setTyped,
    links,
    pickVscodeFile,
    webStorage,
  };
}

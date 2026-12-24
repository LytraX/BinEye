/**
 * Where the sidebar's pins are kept on this device: Save to file's per-device map (DOCUMENT.md,
 * "The per-device map"), as a second kind of entry under the same owner (the approvals' owner:
 * the document's id and its file). The desktop host's map in the app's data, VS Code's in the
 * extension's `globalStorage`, the web's in IndexedDB. Save As copies the entries with the
 * destinations, and an open prunes them (document.ts).
 *
 * The document's identity is its file: an Untitled document has none (the desktop without a path,
 * the web without a file handle, VS Code's untitled editor), and its pins are the session's. The
 * scope names the file, so a first save or a Save As changes it and writes the session's pins.
 */
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import { documents } from '@/bitsmixer/features/document/document';
import * as vs from '@/bitsmixer/features/document/vscode-host';
import * as web from '@/bitsmixer/features/document/web-storage';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { placesKey, usePanePlaces } from '@/bitsmixer/stores/pane-places';
import { placesIn } from '@features/node-canvas/monitor-sidebar/pane-places';
import type { PinsBackend } from '@features/node-canvas/monitor-sidebar/sidebar-store';

/** The web's owner for a file handle, found once per document and handle */
const webOwners = new WeakMap<FileSystemFileHandle, Promise<string>>();

function webOwner(doc: string, slot: string, file: FileSystemFileHandle): Promise<string> {
  let owner = webOwners.get(file);
  if (!owner) {
    owner = web.saveDestinationOwner(doc, slot, file);
    webOwners.set(file, owner);
  }
  return owner;
}

/** The scope a read or write is for, from its key: the host's own handle on the document */
const scopes = new Map<string, ReturnType<typeof documents.saveNodeScope>>();

export const hostPins: PinsBackend = {
  scope() {
    const scope = documents.saveNodeScope();
    let key: string | null = null;
    if (documents.host === 'desktop')
      key = scope.path ? `desktop\n${scope.doc}\n${scope.path}` : null;
    else if (documents.host === 'vscode') {
      // VS Code's map would take an Untitled document under its untitled URI, an owner never
      // opened again: its pins stay the session's until it has a file, as on the other hosts.
      // After a Save As the saved file's own editor has them (VS Code opens it anew)
      const { hasFile, path } = useDocStore.getState();
      key = hasFile && !documents.pinsHandedOff ? `vscode\n${scope.doc}\n${path ?? ''}` : null;
    } else if (scope.file) key = `web\n${scope.doc}\n${scope.slot}\n${scope.file.name}`;
    if (key) scopes.set(key, scope);
    return key;
  },
  async read(key, sheet) {
    const scope = scopes.get(key);
    if (!scope) return null;
    const { doc, path, slot, file } = scope;
    if (documents.host === 'desktop') {
      const reply = await docFile(globalThis, { op: 'savePins', doc, docPath: path, sheet });
      return Array.isArray(reply.pins) ? reply.pins.map(String) : [];
    }
    if (documents.host === 'vscode') {
      const reply = await vs.request({ op: 'saveNodePins', doc, sheet });
      return Array.isArray(reply.pins) ? reply.pins.map(String) : [];
    }
    if (!file) return null;
    return web.webPins(doc, await webOwner(doc, slot, file), sheet, 'panel');
  },
  async write(key, sheet, pins) {
    const scope = scopes.get(key);
    if (!scope) return;
    const { doc, path, slot, file } = scope;
    if (documents.host === 'desktop') {
      await docFile(globalThis, { op: 'saveSetPins', doc, docPath: path, sheet, pins: [...pins] });
    } else if (documents.host === 'vscode') {
      await vs.request({ op: 'saveNodeSetPins', doc, sheet, pins: [...pins] });
    } else if (file) {
      await web.setWebPins(doc, await webOwner(doc, slot, file), sheet, pins, 'panel');
    }
  },
};

/**
 * The pins of the sidebar's own window, beside the panel's in the same map; the pane each is in is
 * kept in the settings (pane-places.ts). VS Code hasn't the window: there's nothing to read or write
 * there
 */
export const windowPins: PinsBackend = {
  scope: () => (documents.host === 'vscode' ? null : hostPins.scope()),
  async read(key, sheet) {
    const scope = scopes.get(key);
    if (!scope) return null;
    const { doc, path, slot, file } = scope;
    if (documents.host === 'desktop') {
      const reply = await docFile(globalThis, {
        op: 'savePins',
        doc,
        docPath: path,
        sheet,
        place: 'window',
      });
      return Array.isArray(reply.pins) ? reply.pins.map(String) : [];
    }
    if (!file) return null;
    return web.webPins(doc, await webOwner(doc, slot, file), sheet, 'window');
  },
  placesOf(key, sheet) {
    const scope = scopes.get(key);
    return scope ? placesIn(usePanePlaces, placesKey(scope.doc, sheet)) : {};
  },
  writePlaces(key, sheet, places) {
    const scope = scopes.get(key);
    if (scope) usePanePlaces.getState().setPlaces(placesKey(scope.doc, sheet), places);
  },
  async write(key, sheet, pins) {
    const scope = scopes.get(key);
    if (!scope) return;
    const { doc, path, slot, file } = scope;
    if (documents.host === 'desktop') {
      await docFile(globalThis, {
        op: 'saveSetPins',
        doc,
        docPath: path,
        sheet,
        pins: [...pins],
        place: 'window',
      });
    } else if (file) {
      await web.setWebPins(doc, await webOwner(doc, slot, file), sheet, pins, 'window');
    }
  },
};

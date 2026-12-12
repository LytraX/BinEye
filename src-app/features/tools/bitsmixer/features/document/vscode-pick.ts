/**
 * VS Code's files for the sheet (VSCODE.md, "Links"): a file the user picks in the extension's
 * dialog, and a link the extension's rules let through, each copied into the editor's private
 * file system, where the engine's worker reads it. The copy is a snapshot by construction: a
 * change on disk is found by a stat (links.ts' focus check), and Reload copies it again.
 */
import type { PickedFile } from '@/bitsmixer/engine/files';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import * as vs from './vscode-host';
import * as web from './web-storage';

/** Above this a copy shows its progress in the toolbar */
const LONG_COPY_BYTES = 64 * 1024 * 1024;
let n = 0;

/** A file the extension opened (its token), copied into a new file of the editor's folder */
export async function copyOpened(
  o: { token: string; size: number },
  kind: string
): Promise<{ handle: FileSystemFileHandle; name: string }> {
  const name = `${kind}-${++n}.bin`;
  const h = (await web.editorHandle(name, true)) as FileSystemFileHandle;
  const long = o.size > LONG_COPY_BYTES;
  const d = useDocStore.getState();
  try {
    // The progress only: a message the sheet shows (a restore's lost inputs) stays
    if (long) d.set({ progress: { done: 0, total: o.size } });
    await vs.copyIn(o.token, o.size, h, done => {
      if (long) useDocStore.getState().set({ progress: { done, total: o.size } });
    });
    return { handle: h, name };
  } catch (error) {
    await web.removeEditorEntry(name);
    throw error;
  } finally {
    if (long) useDocStore.getState().set({ progress: null });
    void vs.request({ op: 'close', token: o.token }).catch(() => undefined);
  }
}

/** The extension's open dialog, then the picked file copied in; null when cancelled */
export async function pickVscodeFile(title: string): Promise<PickedFile | null> {
  const r = await vs.request({ op: 'pick', title });
  if (r.cancelled) return null;
  const o = r as unknown as {
    token: string;
    size: number;
    mtime: string;
    path: string;
    name: string;
  };
  const { handle, name } = await copyOpened(o, 'pick');
  return {
    source: handle,
    name: o.name,
    path: o.path,
    mtime: o.mtime,
    copy: name,
    vscodeFile: o.token,
  };
}

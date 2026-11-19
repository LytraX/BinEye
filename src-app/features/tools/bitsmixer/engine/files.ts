/**
 * A file the user gives (the open dialog's path on the desktop, a `File` on the web: picked or
 * dropped) as a node's source (bitsmixer-sources.md 2.1; nodes 2.3):
 * - a File node: embedded up to 16 MiB (the engine copies it into the document), linked above;
 * - an Input node (*Load file…*): always copied in, up to 16 MiB; no link is kept.
 */
import i18n from 'i18next';
import { EMBED_DEFAULT_MAX_BYTES } from '@shared/format/bitsmixer/manifest';
import { runtime } from './runtime';
import { documents } from '../document/document';
import { linkPicked } from '../document/links';
import { useSheetStore } from '../store/sheet-store';
import { useSourceStore } from '../store/source-store';
import { formatSize } from '../ui/format';

export interface PickedFile {
  /** A path (the desktop), a File (the web), or (VS Code) the copy of the picked file in the
   * editor's private file system, made from the extension's dialog (document/vscode-pick.ts) */
  source: string | File | FileSystemFileHandle;
  /** VS Code: the picked file's path and time (the copy has neither), and the copy's name */
  path?: string;
  mtime?: string;
  copy?: string;
  name: string;
  /** The web, Chromium: the picked file's handle, kept for the link */
  handle?: FileSystemFileHandle | null;
}

/** Opens the file for the engine and makes it the node's source; the failure's message, or null */
export async function openFileInto(nodeId: string, picked: PickedFile): Promise<string | null> {
  try {
    const node = useSheetStore.getState().nodes.find(n => n.id === nodeId);
    if (!node || (node.kind !== 'file' && node.kind !== 'input')) return null;
    const client = await runtime.ensureClient();
    const ref = await client.openFile(picked.source);
    const sources = useSourceStore.getState();
    const id = sources.newId();
    if (node.kind === 'input') {
      if (ref.size > EMBED_DEFAULT_MAX_BYTES) {
        await client.closeFile(ref.file).catch(() => undefined);
        return i18n.t('tools.bitsmixer.nodes.input.tooLarge', {
          max: formatSize(EMBED_DEFAULT_MAX_BYTES),
          name: picked.name,
          size: formatSize(ref.size),
        });
      }
      sources.put(id, documents.embedFile(id, ref.file, picked.name, ref.size, 'data'));
    } else if (ref.size <= EMBED_DEFAULT_MAX_BYTES) {
      sources.put(id, documents.embedFile(id, ref.file, picked.name, ref.size, 'file'));
    } else {
      sources.put(id, await linkPicked(id, ref, picked));
    }
    useSheetStore.getState().setSource(nodeId, id);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

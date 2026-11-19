/**
 * A file the user gave (the open dialog's path on the desktop, a `File` on the web: picked or
 * dropped) opened for the engine and set on a file node.
 */
import { runtime } from './runtime';
import { useSheetStore } from '../store/sheet-store';

/** Opens the file for the engine and sets it on the node; the failure's message, or null */
export async function openFileInto(
  nodeId: string,
  source: string | File,
  name: string
): Promise<string | null> {
  try {
    const client = await runtime.ensureClient();
    const ref = await client.openFile(source);
    useSheetStore.getState().setFile(nodeId, { ref: ref.file, name, size: ref.size });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

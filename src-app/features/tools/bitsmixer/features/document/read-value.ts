/** Values read whole from the document, for what the page makes of them */
import { runtime } from '@/bitsmixer/engine/runtime';
import { readSource, type SourceRuntime } from '@/bitsmixer/stores/source-store';

/** Null when it can't be read */
export async function readValue(source: SourceRuntime, size: number): Promise<Uint8Array | null> {
  try {
    return await readSource(await runtime.ensureClient(), source, size);
  } catch {
    return null;
  }
}

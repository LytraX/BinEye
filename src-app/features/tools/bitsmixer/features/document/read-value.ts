/** Values read whole from the document, for what the page makes of them */
import type { SourceDoc } from '@shared/format/bitsmixer/schema';
import { encodingOf, loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { chainSource } from '@shared/tools/bitsmixer/edit/collapse-env';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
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

/** An embedded value of these bytes as a chain keeps it, a text as that text */
export async function sourceInChain(ref: SourceDoc, captured: Uint8Array): Promise<SourceDoc> {
  const { mode, encoding } = lookOf(ref);
  // Without its table the text would be kept as hex
  if (mode === 'text' && encodingOf(encoding)?.ready === false)
    await loadEncoding(encoding).catch(() => undefined);
  return chainSource({ ref, captured });
}

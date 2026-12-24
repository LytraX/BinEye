import { hexToBytes } from '@shared/utils/hex';
import { inlineRef } from '@shared/tools/bitsmixer/edit/input-value';
import { lookOf } from '@shared/tools/bitsmixer/input-look';
import type { BytesForm } from '@shared/tools/bitsmixer/projection/sheet';
import { documents } from '@/bitsmixer/features/document/document';
import { useSourceStore } from '@/bitsmixer/stores/source-store';

/**
 * Typed bytes as the source's reference (inline) and the engine's value; `form` is the editor's
 * mode (the e2e checks' way in)
 */
export function setTyped(sourceId: string, hex: string, form: BytesForm): void {
  const store = useSourceStore.getState();
  const s = store.sources[sourceId];
  if (!s) return;
  const look = { ...lookOf(s.ref), mode: form };
  const ref = inlineRef(sourceId, hexToBytes(hex), look);
  documents.forget(sourceId);
  store.put(sourceId, { ref, state: 'ready', value: { hex }, size: hex.length / 2 });
}

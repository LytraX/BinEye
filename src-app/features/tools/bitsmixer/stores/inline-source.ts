import type { InlineDataDoc } from '@shared/format/bitsmixer/schema';
import { encodingOf, loadEncoding } from '@shared/tools/bitsmixer/encodings/encodings';
import { unreadDataReason } from '@shared/tools/bitsmixer/links/unread-source';
import { encodingAwaited, inlineBytes } from '@shared/tools/bitsmixer/projection/inline-data';
import { bytesToHex } from '@shared/utils/hex';
import { useSourceStore, type SourceRuntime } from './source-store';

/**
 * An inline value as the source store has it. A text whose encoding's tables aren't here is
 * `resolving`, and the store gets its value, or that it can't be read, once they are
 */
export function inlineRuntime(ref: InlineDataDoc): SourceRuntime {
  const encoding = encodingAwaited(ref);
  if (encoding) {
    void loadEncoding(encoding)
      .catch(() => null)
      .then(() => {
        const store = useSourceStore.getState();
        const now = store.sources[ref.id];
        if (now?.ref === ref && now.state === 'resolving')
          store.put(ref.id, encodingOf(encoding)?.ready ? inlineRuntime(ref) : unread(ref));
      });
    return { ref, state: 'resolving', value: null, size: null };
  }
  // The engine takes typed bytes as hex, whatever the text's encoding
  const bytes = inlineBytes(ref);
  return bytes
    ? { ref, state: 'ready', value: { hex: bytesToHex(bytes) }, size: bytes.length }
    : unread(ref);
}

const unread = (ref: InlineDataDoc): SourceRuntime => ({
  ref,
  state: 'unsupported-here',
  value: null,
  size: null,
  detail: unreadDataReason(ref),
});

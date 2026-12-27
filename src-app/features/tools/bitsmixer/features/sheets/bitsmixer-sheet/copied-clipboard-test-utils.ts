/** Nodes as another window of BinEye put them on the clipboard, for a paste's event */
import { putCopied } from '@features/node-canvas/canvas/copied-content';
import type { ManifestDoc } from '@shared/format/bitsmixer';
import { writeCopiedNodes, type CopiedNodes } from '@shared/format/bitsmixer/copied-nodes';

export function copiedClipboard(
  document: ManifestDoc,
  entries: CopiedNodes['entries'] = new Map()
): DataTransfer {
  const held = new Map<string, string>();
  const size = [...entries.values()].reduce((sum, bytes) => sum + bytes.length, 0);
  const text = writeCopiedNodes({ id: 'copy', size, document, entries });
  putCopied({ setData: (type, value) => void held.set(type, value) }, text, 1);
  const data = {
    types: [...held.keys()],
    files: [],
    items: [],
    getData: (type: string) => held.get(type) ?? '',
  };
  return data as unknown as DataTransfer;
}

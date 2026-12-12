/**
 * VS Code's chain library (bitsmixer-chains.md 2.6; VSCODE.md, "The chain library"): the extension
 * host keeps it in `<globalStorage>/bitsmixer/library/` (Node `fs`, a lock file) and answers each
 * operation (`library` request). After a change it tells every BitsMixer editor of its window at
 * once (`library` event); another window's extension host can't tell this one, so the page reads
 * the library again when the window comes back (`focus`).
 */
import type { LibraryOp, LibraryReplies } from '@shared/tools/bitsmixer/library/store';
import { onEvent, request } from '@/bitsmixer/features/document/vscode-host';
import type { LibraryBackend } from './library';

export function vscodeLibraryBackend(): LibraryBackend {
  return {
    host: 'vscode',
    async run<A extends LibraryOp>(op: A): Promise<LibraryReplies[A['action']]> {
      const r = await request({ op: 'library', call: { ...op } });
      return r.reply as LibraryReplies[A['action']];
    },
    subscribe(fn) {
      return onEvent(e => {
        if (e.event === 'library' || e.event === 'focus') fn();
      });
    },
    announce() {
      // The extension tells this window's editors itself, once a change is written
    },
  };
}

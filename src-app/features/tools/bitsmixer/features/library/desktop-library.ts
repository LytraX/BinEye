/**
 * The desktop's chain library (bitsmixer-chains.md 2.6; HOST.md, `library`): the host keeps it in
 * `<app data>/BinEye/bitsmixer/library/` and answers each operation (`__bmDocFile`, op `library`)
 * with the same replies as the other hosts, in `{ ok: true, reply }` (`@shared/tools/bitsmixer/library/store`). Each window
 * is its own process with no news between them, so a window reads the library again when it's
 * shown or focused, and before every write.
 */
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import type { LibraryOp, LibraryReplies } from '@shared/tools/bitsmixer/library/store';
import type { LibraryBackend } from './library';

export function desktopLibraryBackend(win: Window & typeof globalThis = window): LibraryBackend {
  return {
    host: 'desktop',
    rereadBeforeWrite: true,
    async run<A extends LibraryOp>(op: A): Promise<LibraryReplies[A['action']]> {
      // The reply is wrapped: `docFile` throws a host's refusal, and `changed` is an answer
      const r = await docFile(win, { ...op, op: 'library' });
      return r.reply as LibraryReplies[A['action']];
    },
    subscribe(fn) {
      const onFocus = (): void => fn();
      const onVisible = (): void => {
        if (win.document.visibilityState === 'visible') fn();
      };
      win.addEventListener('focus', onFocus);
      win.document.addEventListener('visibilitychange', onVisible);
      return () => {
        win.removeEventListener('focus', onFocus);
        win.document.removeEventListener('visibilitychange', onVisible);
      };
    },
    announce() {
      // Nothing to tell: the other windows read the library again when they're shown
    },
  };
}

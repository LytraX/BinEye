/**
 * What kind of content the clipboard has, for what pastes it: never the content itself, which a page
 * would have to ask the user for.
 * - The desktop's host is told of each change by its system (HOST.md, "Paste").
 * - Chrome and Edge tell the page (`clipboardchange`), once the user has pressed something in it.
 * - Any other host says nothing: `unknown`. VS Code on Linux isn't listened to: with a listener, a
 *   clipboard that quickly changes hands leaves its web view without an answer to the next paste
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import type { ClipboardKind } from '@shared/host/bindings';
import { detectPlatform, isVSCode } from '@utils/system';
import { OsPlatforms } from '@utils/types';

const useKind = create<{ kind: ClipboardKind }>()(() => ({ kind: 'unknown' }));
const tell = (kind: ClipboardKind) => useKind.setState({ kind });

/**
 * The kind by the types a browser tells. It names a text, HTML and PNG only: with none of them there
 * may be files, or nothing. The file managers of Linux and macOS put the files' names beside them, so
 * a plain text alone may be files there
 */
export function kindOfTypes(types: readonly string[], os: string): ClipboardKind {
  const text = types.includes('text/plain');
  const picture = types.includes('image/png');
  if (text && picture) return 'both';
  if (text) return os === OsPlatforms.Windows || types.includes('text/html') ? 'text' : 'unknown';
  return picture ? 'picture' : 'unknown';
}

/**
 * For a paste of the desktop that begins: call what it gives when nothing came of it. A program can
 * leave an empty text on the clipboard, which only a paste finds out. Not when something was copied
 * meanwhile
 */
export function watchForNothing(): () => void {
  const before = useKind.getState();
  return () => {
    if (useKind.getState() === before) tell('none');
  };
}

let following = false;

function follow(): void {
  if (following) return;
  following = true;
  if (window.clipboardKind) {
    let changed = false;
    window.bineye.clipboard = kind => {
      changed = true;
      tell(kind);
    };
    void window.clipboardKind().then(
      ({ kind }) => {
        if (!changed) tell(kind);
      },
      () => undefined
    );
    return;
  }
  const clipboard = navigator.clipboard as Clipboard | undefined;
  const { os } = detectPlatform();
  if (isVSCode && os === OsPlatforms.Linux) return;
  clipboard?.addEventListener('clipboardchange', event =>
    tell(kindOfTypes((event as Event & { types?: readonly string[] }).types ?? [], os))
  );
}

export function useClipboardKind(): ClipboardKind {
  useEffect(follow, []);
  return useKind(s => s.kind);
}

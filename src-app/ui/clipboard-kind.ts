/**
 * What kind of content the clipboard has, for what pastes it: never the content itself, which a page
 * would have to ask the user for.
 * - The desktop's host is told of each change by its system (HOST.md, "Paste").
 * - Chrome and Edge tell the page (`clipboardchange`), once the user has pressed something in it.
 * - Any other host says nothing: `unknown`.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import type { ClipboardKind } from '@shared/host/bindings';

const useKind = create<{ kind: ClipboardKind }>()(() => ({ kind: 'unknown' }));
const tell = (kind: ClipboardKind) => useKind.setState({ kind });

/**
 * The kind by the types a browser tells. It names a text, HTML and PNG only: with none of them there
 * may be files, or nothing
 */
export function kindOfTypes(types: readonly string[]): ClipboardKind {
  const text = types.includes('text/plain');
  const picture = types.includes('image/png');
  if (text && picture) return 'both';
  return text ? 'text' : picture ? 'picture' : 'unknown';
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
  clipboard?.addEventListener('clipboardchange', event =>
    tell(kindOfTypes((event as Event & { types?: readonly string[] }).types ?? []))
  );
}

export function useClipboardKind(): ClipboardKind {
  useEffect(follow, []);
  return useKind(s => s.kind);
}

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

interface Known {
  kind: ClipboardKind;
  /** How many nodes, where this window put them there */
  nodes: number | null;
}

const useKind = create<Known>()(() => ({ kind: 'unknown', nodes: null }));

/** Word of this window's own copy comes at once: any later one is of another */
const OWN_MS = 1000;
let copiedAt = -OWN_MS;

const tell = (kind: ClipboardKind) =>
  useKind.setState(({ nodes }) => ({
    kind,
    nodes: kind === 'nodes' && performance.now() - copiedAt < OWN_MS ? nodes : null,
  }));

export function noteCopiedNodes(nodes: number): void {
  copiedAt = performance.now();
  useKind.setState({ nodes });
}

/**
 * The kind by the types a browser tells. It names a text, HTML and PNG only: with none of them there
 * may be files, or nothing. The file managers of Linux and macOS put the files' names beside them, so
 * a plain text alone may be files there. Copied nodes are HTML with no text beside it
 */
export function kindOfTypes(types: readonly string[], os: string): ClipboardKind {
  const text = types.includes('text/plain');
  const picture = types.includes('image/png');
  if (text && picture) return 'both';
  if (text) return os === OsPlatforms.Windows || types.includes('text/html') ? 'text' : 'unknown';
  if (picture) return 'picture';
  return types.includes('text/html') ? 'nodes' : 'unknown';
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

/** Whether the clipboard still has the nodes this window put there, as far as it's told */
export const isStillOwnCopy = (): boolean => useKind.getState().nodes !== null;

export const useCopiedNodes = (): number | null => useKind(s => s.nodes);

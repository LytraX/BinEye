/**
 * The chain library (bitsmixer-chains.md 2.6): `getLibrary()` is this page's, over its host's
 * storage (the desktop's host, the web's private file system, or VS Code's extension).
 */
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import { isVSCode } from '@utils/system';
import { desktopLibraryBackend } from './desktop-library';
import { Library } from './library';
import { vscodeLibraryBackend } from './vscode-library';
import { webLibraryBackend } from './web-library';

export * from './library';

let library: Library | null = null;

/** A library over this page's host, opened afresh at its first use */
export function createLibrary(): Library {
  return new Library(
    hasDesktopHost(globalThis)
      ? desktopLibraryBackend()
      : isVSCode
        ? vscodeLibraryBackend()
        : webLibraryBackend()
  );
}

/** This page's library */
export function getLibrary(): Library {
  library ??= createLibrary();
  return library;
}

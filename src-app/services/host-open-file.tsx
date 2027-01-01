/**
 * Opening a file the desktop host hands over by path. Two entries share `openFileFromPath`:
 * - the startup one (`features/index-controller`): a file from the command line, shown with the
 *   index screen's alert when it can't be opened;
 * - `HostOpenFile` below, the running-app one: on macOS an 'odoc' Apple Event reaches the live
 *   app (`src-bin/system/MacOpenDocuments.h`) and the host calls `window.bineye.openFile` with
 *   the path. That entry shows errors as snacks.
 * A Words document's unsaved changes are only in the session that the file takes the place of, so
 * both ask about them, like the toolbar's Open. BitsMixer keeps its own.
 * Spec: docs/en/architecture/HOST.md.
 */
import i18n from 'i18next';
import { useEffect, useRef } from 'react';
import { NavigateFunction, useNavigate } from 'react-router';
import { TOOL_ROUTES } from '@shared/domain/tools';
import { tryLoadDocumentData } from '@shared/tools/words/document-loader';
import { showSnack } from '@shared/ui/snack';
import { openDocument } from '@/words/stores';
import { FileSystemAdapter } from '@utils/filesystem';
import { kindOfPath, requestBitsMixerOpen } from '@features/tools/bitsmixer/open-request';
import { useConfirmReplace } from '@features/tools/use-confirm-replace';

/** Why `openFileFromPath` did not open the file */
export type OpenFileFailure =
  /** the host could not read the file; `reason` is what the binding reported */
  | { kind: 'read'; reason: string }
  /** the file is not a readable BinEye document; `message` is the loader's explanation */
  | { kind: 'parse'; message: string }
  /** Another document took the place while this one was read (`isFree`) */
  | { kind: 'taken' }
  /** The user keeps the open document (`confirm`) */
  | { kind: 'kept' };

/**
 * Open the file at `path`: `readFile` → `tryLoadDocumentData` → `openDocument` → navigate to
 * its tool. On a failure nothing is opened and the current document stays; the caller shows the
 * reason its own way (the startup path an alert, the running-app path a snack). `asked`: the user
 * was asked about the open document's changes first (open-request.ts). `isFree` is asked again once
 * the file is read, before anything is replaced. `confirm` is asked before a document of Words' is.
 */
export async function openFileFromPath(
  path: string,
  navigate: NavigateFunction,
  {
    atStartup = false,
    asked = false,
    isFree = () => true,
    confirm = () => Promise.resolve(true),
  }: {
    atStartup?: boolean;
    asked?: boolean;
    isFree?: () => boolean;
    confirm?: () => Promise<boolean>;
  } = {}
): Promise<OpenFileFailure | null> {
  // A BitsMixer document goes to BitsMixer, which reads it in place: its first bytes
  // say so, and nothing reads it whole as text
  const kind = await kindOfPath(path);
  switch (kind) {
    case 'bitsmixer':
      void requestBitsMixerOpen({ path, atStartup, asked });
      void navigate(TOOL_ROUTES.bitsmixer);
      return null;
    case 'words':
    case 'unknown':
      break;
    default:
      return kind satisfies never;
  }

  if (!window.readFile) {
    return { kind: 'read', reason: 'the readFile binding is missing' };
  }

  let data: string;
  let mark: string | undefined;

  try {
    const fileData = await window.readFile(path);

    if (!fileData.success || !fileData.data) {
      return { kind: 'read', reason: fileData.error || 'Unknown error' };
    }

    ({ data, mark } = fileData);
  } catch (e) {
    return { kind: 'read', reason: e instanceof Error ? e.message : String(e) };
  }

  const loaded = tryLoadDocumentData({ showErrorSnack: false, data });

  if (!loaded.success) {
    return { kind: 'parse', message: loaded.error };
  }

  if (!(await confirm())) return { kind: 'kept' };
  if (!isFree()) return { kind: 'taken' };
  openDocument(loaded.data, { path, name: FileSystemAdapter.getFileNameFromPath(path), mark });
  void navigate(loaded.navigationRoute);
  return null;
}

/**
 * Registers `window.bineye.openFile` while the app is mounted (the desktop host sets
 * `window.bineye`; the web and VS Code have no host to call it). Mounted inside the router at
 * any route, it can show the unsaved-changes prompt and the error snacks, and navigate to the
 * tool from wherever the app is. The handlers go through a ref: `useNavigate()` returns a new
 * function with every location change, and the entry must not be re-registered on each of them.
 */
export function HostOpenFile() {
  const navigate = useNavigate();
  const confirmReplace = useConfirmReplace();

  const handlers = useRef({ navigate, confirmReplace });

  useEffect(() => {
    handlers.current = { navigate, confirmReplace };
  });

  useEffect(() => {
    if (!window.bineye) {
      return;
    }

    window.bineye.openFile = path =>
      void (async () => {
        const failure = await openFileFromPath(path, handlers.current.navigate, {
          confirm: () => handlers.current.confirmReplace('words'),
        });

        if (failure && failure.kind !== 'kept') {
          showSnack(
            failure.kind === 'parse' ? failure.message : i18n.t('messages.file.open.error'),
            { variant: 'error' }
          );
        }
      })();

    return () => {
      delete window.bineye.openFile;
    };
  }, []);

  return null;
}

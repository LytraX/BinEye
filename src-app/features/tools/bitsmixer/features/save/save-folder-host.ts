import i18n from 'i18next';
import { folderKey } from '@shared/tools/bitsmixer/links/save-bindings';
import { isSaveEntryName } from '@shared/tools/bitsmixer/save-entry-name';
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { documents } from '@/bitsmixer/features/document/document';
import { fillStaged, fillVscodeSave, saveWeb } from '@/bitsmixer/features/document/links';
import * as vs from '@/bitsmixer/features/document/vscode-host';
import * as web from '@/bitsmixer/features/document/web-storage';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { saveFailureText } from './save-monitor';
import { SaidError } from './save-value';
import { destinationState, type Scope } from './save-node-host';
import { writeList } from './save-list';
import type { SaveNodeHost } from './save-node-model';

const K = 'tools.bitsmixer.nodes.save.folder';
const caseSensitive = !/Win|Mac/i.test(navigator.platform);

type WritableDirectory = FileSystemDirectoryHandle & {
  keys(): AsyncIterable<string>;
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
};

const isNotFound = (error: unknown) =>
  error instanceof DOMException && error.name === 'NotFoundError';

/** The folders written into since the document opened: handles have no path to tell them by */
const directories: FileSystemDirectoryHandle[] = [];

useDocStore.subscribe((now, before) => {
  if (
    now.docId !== before.docId ||
    (now.closing && !before.closing) ||
    (now.busy === 'opening' && before.busy !== 'opening')
  )
    directories.length = 0;
});

async function directoryId(folder: FileSystemDirectoryHandle): Promise<string> {
  for (const known of directories)
    if (await folder.isSameEntry(known)) return String(directories.indexOf(known));
  return String(directories.push(folder) - 1);
}

function namesIn(reply: Record<string, unknown>): string[] {
  const names: unknown = reply.names;
  if (!Array.isArray(names)) return [];
  return names.filter((name): name is string => typeof name === 'string');
}

export function saveFolderHost(
  node: string,
  title: string | undefined,
  scope: Scope
): SaveNodeHost {
  const { doc, path, slot, file } = scope;
  const ref = { doc, node };
  const native = { ...ref, docPath: path };
  const folderFlag = { ...ref, folder: true };
  const nativeFolder = { ...native, folder: true };
  const failure = (reason: string) => new SaidError(i18n.t(`${K}.${reason}`));
  const stillHere = () => {
    const now = documents.saveNodeScope();
    if (now.doc !== doc || now.path !== path || now.slot !== slot || now.file !== file)
      throw failure('changed');
  };
  const checkedName = (name: string) => {
    if (!isSaveEntryName(name)) throw failure('entry');
  };
  const errorText = (error: unknown) =>
    error instanceof SaidError ? error.message : saveFailureText(error);

  if (documents.host === 'desktop') {
    const status = async () =>
      destinationState(await docFile(globalThis, { op: 'saveStatus', ...nativeFolder }));
    return {
      status,
      choose: async () => {
        stillHere();
        const host = globalThis as typeof globalThis & {
          bmChooseSaveFolder(
            doc: string,
            path: string,
            node: string
          ): Promise<{ success: boolean; error?: string }>;
        };
        const result = await host.bmChooseSaveFolder(doc, path, node);
        if (!result.success && result.error && result.error !== 'user-cancelled')
          throw new BmError('refused', result.error, { reason: result.error });
      },
      adopt: async () => {
        await docFile(globalThis, { op: 'saveAdopt', ...nativeFolder });
      },
      forget: async () => {
        await docFile(globalThis, { op: 'saveForget', ...nativeFolder });
      },
      write: async () => {
        stillHere();
        const current = await status();
        if (current.kind !== 'ready') throw failure('changed');
        return writeList(node, title, {
          identity: current.file.path ?? current.file.name,
          caseSensitive,
          name: current.file.name,
          names: async () =>
            namesIn(await docFile(globalThis, { op: 'saveFolderEntries', ...native })),
          write: async (name, replace, fill, signal) => {
            checkedName(name);
            const client = await runtime.ensureClient();
            stillHere();
            const check = await status();
            if (check.kind !== 'ready' || check.file.path !== current.file.path)
              throw failure('changed');
            signal.throwIfAborted();
            const opened = await docFile(globalThis, {
              op: 'saveFolderOpen',
              ...native,
              name,
              replace,
            });
            await fillStaged(
              client,
              String(opened.file),
              fill,
              opened.replaces === true ? 'untouched' : 'removed',
              signal
            );
          },
        });
      },
      failure: errorText,
    };
  }
  if (documents.host === 'vscode') {
    const status = async () =>
      destinationState(await vs.request({ op: 'saveNodeStatus', ...folderFlag }));
    return {
      status,
      choose: async () => {
        await vs.request({ op: 'saveFolderChoose', ...ref });
      },
      adopt: async () => {
        await vs.request({ op: 'saveNodeAdopt', ...folderFlag });
      },
      forget: async () => {
        await vs.request({ op: 'saveNodeForget', ...folderFlag });
      },
      write: async () => {
        stillHere();
        const current = await status();
        if (current.kind !== 'ready') throw failure('changed');
        return writeList(node, title, {
          identity: current.file.path ?? current.file.name,
          caseSensitive,
          name: current.file.name,
          names: async () => namesIn(await vs.request({ op: 'saveFolderEntries', ...ref })),
          write: async (name, replace, fill, signal) => {
            checkedName(name);
            await fillVscodeSave(
              fill,
              async (src, size) => {
                stillHere();
                const check = await status();
                if (check.kind !== 'ready' || check.file.path !== current.file.path)
                  throw failure('changed');
                signal.throwIfAborted();
                return vs.request({
                  op: 'saveNodeWrite',
                  ...ref,
                  src,
                  size,
                  entry: { name, replace },
                });
              },
              replace ? 'untouched' : 'removed',
              { signal }
            );
          },
        });
      },
      failure: errorText,
    };
  }

  let owner = '';
  let folder: FileSystemDirectoryHandle | null = null;
  return {
    status: async () => {
      if (!web.hasDirectoryPicker()) return { kind: 'unsupported' };
      owner ||= await web.saveDestinationOwner(doc, slot, file);
      const current = await web.webSaveFolder(doc, owner, node);
      folder = current.folder;
      return folder
        ? { kind: 'ready', file: { name: folder.name } }
        : current.offer
          ? { kind: 'offer', file: { name: current.offer.name } }
          : { kind: 'empty' };
    },
    choose: () => {
      stillHere();
      return web.chooseWebSaveFolder(doc, owner, node);
    },
    adopt: () => web.adoptWebSaveFolder(doc, owner, node),
    forget: () => web.forgetWebSaveDestination(doc, owner, folderKey(node)),
    write: async () => {
      stillHere();
      const out: WritableDirectory | null = folder as WritableDirectory | null;
      if (!out) throw failure('changed');
      if (
        out.requestPermission &&
        (await out.requestPermission({ mode: 'readwrite' })) !== 'granted'
      )
        throw failure('permission');
      return writeList(node, title, {
        identity: await directoryId(out),
        caseSensitive,
        name: out.name,
        names: async () => {
          const names: string[] = [];
          try {
            for await (const name of out.keys()) names.push(name);
          } catch (error) {
            if (!isNotFound(error)) throw error;
            throw new BmError('refused', 'the folder is gone', { reason: 'save-folder-gone' });
          }
          return names;
        },
        write: async (name, replace, fill, signal) => {
          checkedName(name);
          stillHere();
          const current = (await web.webSaveFolder(doc, owner, node)).folder;
          if (!current || !(await out.isSameEntry(current))) throw failure('changed');
          const existing = await out.getFileHandle(name).catch((error: unknown) => {
            if (isNotFound(error)) return null;
            throw error;
          });
          if (existing) {
            if (!replace) throw failure('entry');
            if (file && (await existing.isSameEntry(file))) throw failure('reading');
            for (const id of Object.keys(useSourceStore.getState().sources)) {
              const handle = await web.getHandle(doc, id);
              if (handle && (await existing.isSameEntry(handle))) throw failure('reading');
            }
          }
          signal.throwIfAborted();
          const dest = existing ?? (await out.getFileHandle(name, { create: true }));
          try {
            await saveWeb(doc, name, fill, dest, { signal }, true);
          } catch (error) {
            if (!existing) await out.removeEntry(name).catch(() => undefined);
            throw error;
          }
        },
      });
    },
    failure: errorText,
  };
}

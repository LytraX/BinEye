import i18n from 'i18next';
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { runtime } from '@/bitsmixer/engine/runtime';
import { documents } from '@/bitsmixer/features/document/document';
import {
  SaveFailed,
  fillVscodeSave,
  saveWeb,
  type FillFile,
  type SaveWatch,
} from '@/bitsmixer/features/document/links';
import * as vs from '@/bitsmixer/features/document/vscode-host';
import * as web from '@/bitsmixer/features/document/web-storage';
import { monitorSaveName, saveFailureText, writeMonitorValue } from './save-monitor';
import type { DestinationState, SaveNodeHost } from './save-node-model';

type Scope = ReturnType<typeof documents.saveNodeScope>;
type Target = (name: string, fill: FillFile, watch?: SaveWatch) => Promise<string | null>;

function state(reply: Record<string, unknown>): DestinationState {
  const corrupt = reply.corrupt === true;
  if (reply.restricted) return { kind: 'restricted' };
  if (typeof reply.name === 'string') {
    return {
      kind: 'ready',
      corrupt,
      file: { name: reply.name, path: typeof reply.path === 'string' ? reply.path : undefined },
    };
  }
  if (typeof reply.offer === 'string')
    return { kind: 'offer', file: { name: reply.offer }, corrupt };
  return { kind: 'empty', corrupt };
}

/** An adapter is for one open document owner and one node. */
export function saveNodeHost(node: string, title: string | undefined, scope: Scope): SaveNodeHost {
  const { doc, path, slot, file } = scope;
  let owner = '';
  let handle: FileSystemFileHandle | null = null;
  let pickerName: string | undefined;
  const ref = { doc, node };
  const native = { ...ref, docPath: path };
  const failure = (key: 'destinationChanged' | 'permission' | 'pickerClick') =>
    new Error(i18n.t(`tools.bitsmixer.nodes.save.${key}`));
  const stillHere = () => {
    const now = documents.saveNodeScope();
    if (now.doc !== doc || now.path !== path || now.slot !== slot || now.file !== file)
      throw failure('destinationChanged');
  };
  const chosenName = () => monitorSaveName(node, title);
  const write = async (target: Target) => {
    const result = await writeMonitorValue(node, title, (...args) => {
      stillHere();
      return target(...args);
    });
    return result?.size ?? null;
  };

  if (documents.host === 'desktop') {
    return {
      status: async () => state(await docFile(globalThis, { op: 'saveStatus', ...native })),
      choose: async () => {
        const name = await chosenName();
        stillHere();
        const binding = globalThis as unknown as {
          bmChooseSaveDestination(
            doc: string,
            path: string,
            node: string,
            name: string
          ): Promise<{ success: boolean; error?: string }>;
        };
        const result = await binding.bmChooseSaveDestination(doc, path, node, name);
        if (result.error === 'save-destinations-unreadable')
          throw new BmError('refused', result.error, { reason: result.error });
        if (!result.success && result.error && result.error !== 'user-cancelled')
          throw new Error(result.error);
      },
      adopt: async () => {
        await docFile(globalThis, { op: 'saveAdopt', ...native });
      },
      forget: async () => {
        await docFile(globalThis, { op: 'saveForget', ...native });
      },
      write: () =>
        write(async (_name, fill, watch) => {
          const client = await runtime.ensureClient();
          stillHere();
          const opened = await docFile(globalThis, { op: 'saveOpen', ...native });
          const fileId = String(opened.file);
          try {
            await fill(client, fileId);
            watch?.signal?.throwIfAborted();
            await docFile(globalThis, { op: 'saveCommit', file: fileId });
          } catch (error) {
            if (error instanceof BmError && error.reason === 'save-stage-kept') throw error;
            await docFile(globalThis, { op: 'saveAbort', file: fileId }).catch(() => undefined);
            throw new SaveFailed(error, 'untouched');
          }
          return null;
        }),
      failure: saveFailureText,
    };
  }
  if (documents.host === 'vscode') {
    return {
      status: async () => state(await vs.request({ op: 'saveNodeStatus', ...ref })),
      choose: async () => {
        const suggestedName = await chosenName();
        stillHere();
        await vs.request({ op: 'saveNodeChoose', ...ref, suggestedName });
      },
      adopt: async () => {
        await vs.request({ op: 'saveNodeAdopt', ...ref });
      },
      forget: async () => {
        await vs.request({ op: 'saveNodeForget', ...ref });
      },
      write: () =>
        write(async (_name, fill, watch) => {
          try {
            await fillVscodeSave(
              fill,
              (src, size) => vs.request({ op: 'saveNodeWrite', ...ref, src, size }),
              watch
            );
          } catch (error) {
            const reason = error instanceof SaveFailed ? error.reason : error;
            // The destination check refuses the write before the extension replaces the file.
            if (reason instanceof vs.VscodeHostError && reason.code === 'being-read')
              throw new SaveFailed(reason, 'untouched');
            throw error;
          }
          return null;
        }),
      failure: saveFailureText,
    };
  }
  return {
    status: async () => {
      if (!web.hasFilePickers()) return { kind: 'download' };
      owner ||= await web.saveDestinationOwner(doc, slot, file);
      const current = await web.webSaveDestination(doc, owner, node);
      handle = current.file;
      if (handle) return { kind: 'ready', file: { name: handle.name } };
      return current.offer
        ? { kind: 'offer', file: { name: current.offer.name } }
        : { kind: 'empty' };
    },
    choose: async () => {
      if (!owner) throw failure('destinationChanged');
      const name = pickerName ?? (await chosenName());
      stillHere();
      try {
        await web.chooseWebSaveDestination(doc, owner, node, name);
        pickerName = undefined;
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'SecurityError') throw error;
        pickerName = name;
        throw failure('pickerClick');
      }
    },
    adopt: () => web.adoptWebSaveDestination(doc, owner, node),
    forget: () => web.forgetWebSaveDestination(doc, owner, node),
    write: async () => {
      stillHere();
      const out = handle as
        | (FileSystemFileHandle & {
            requestPermission?: (mode: { mode: 'readwrite' }) => Promise<PermissionState>;
          })
        | null;
      // The handle was loaded by status. Ask permission directly from the Write click.
      if (
        out?.requestPermission &&
        (await out.requestPermission({ mode: 'readwrite' })) !== 'granted'
      )
        throw failure('permission');
      if (out && file && (await out.isSameEntry(file)))
        throw new Error(i18n.t('tools.bitsmixer.nodes.save.readingFile'));
      return write(async (name, fill, watch) => {
        if (out) {
          const current = (await web.webSaveDestination(doc, owner, node)).file;
          if (!current || !(await out.isSameEntry(current))) throw failure('destinationChanged');
        }
        return saveWeb(doc, name, fill, out, watch, !!out);
      });
    },
    failure: saveFailureText,
  };
}

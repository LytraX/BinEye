/**
 * Where each host keeps which `.env` file a document has, and how it's read there (DOCUMENT.md,
 * "Security"). On the desktop and in VS Code the host has its path and gives its bytes. The web
 * keeps the browser's handle of it beside those of the *Save to file* destinations, and asks for
 * permission only by a press; a browser without such handles gives the file alone, which the page
 * has until the document is closed.
 */
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import { SECRETS_KEY } from '@shared/tools/bitsmixer/links/save-bindings';
import { base64ToBytes } from '@shared/utils/base64';
import { chooseFilesAlone } from '@/bitsmixer/features/document/links';
import * as vs from '@/bitsmixer/features/document/vscode-host';
import * as web from '@/bitsmixer/features/document/web-storage';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import type { SecretsFileProblem } from '@/bitsmixer/stores/secrets';

/** Which file it is; `path` where the host knows it */
export interface ChosenSecretsFile {
  name: string;
  path?: string;
  /** Nothing can find it again once the document is closed */
  isOnlyHeld?: boolean;
}

export type SecretsFileRead = ChosenSecretsFile &
  (
    | { state: 'same' }
    | { state: 'ready'; stamp: string; bytes: Uint8Array }
    | { state: SecretsFileProblem }
  );

/** One document's. What fails otherwise than by the file itself is thrown */
export interface SecretsFileHost {
  /** Null while it has none */
  file(): Promise<ChosenSecretsFile | null>;
  /** `known`: the stamp of the last reading, whose bytes aren't wanted again */
  read(known?: string): Promise<SecretsFileRead | null>;
  /** Asks the user for one. False when they leave it */
  choose(): Promise<boolean>;
  forget(): Promise<void>;
  /** Asks the browser to let the page read it, which takes a press */
  askPermission?(): Promise<void>;
}

/** What the desktop's host and the extension answer, which is the same */
function fileOf({ name, path }: Record<string, unknown>): ChosenSecretsFile | null {
  return typeof name === 'string' && typeof path === 'string' ? { name, path } : null;
}

function readOf(reply: Record<string, unknown>): SecretsFileRead | null {
  const file = fileOf(reply);
  if (!file) return null;
  const { state } = reply;
  if (state !== 'ready') return { ...file, state: state as SecretsFileProblem | 'same' };
  const bytes = base64ToBytes(String(reply.data)) ?? new Uint8Array();
  return { ...file, state, stamp: String(reply.stamp), bytes };
}

interface ChoosesOnDesktop {
  bmChooseSecretsFile?(doc: string, docPath: string): Promise<{ success: boolean; error?: string }>;
}

/** `docPath`: the document's file as the host has the choice by; "" while it has none */
export function onDesktop(doc: string, docPath: string): SecretsFileHost {
  const ask = (op: string, more = {}) => docFile(globalThis, { op, doc, docPath, ...more });
  return {
    file: async () => fileOf(await ask('secretsFile')),
    read: async known => readOf(await ask('secretsRead', known !== undefined ? { known } : {})),
    choose: async () => {
      const host = globalThis as ChoosesOnDesktop;
      const chosen = await host.bmChooseSecretsFile?.(doc, docPath);
      if (chosen?.success) return true;
      if (chosen?.error === 'user-cancelled') return false;
      throw new Error(chosen?.error);
    },
    forget: async () => void (await ask('secretsForget')),
  };
}

/** Restricted Mode has none of it: the extension refuses each of these too */
export function inVscode(doc: string): SecretsFileHost {
  const isTrusted = () => useDocStore.getState().isTrusted;
  return {
    file: async () => (isTrusted() ? fileOf(await vs.request({ op: 'secretsFile', doc })) : null),
    read: async known =>
      isTrusted() ? readOf(await vs.request({ op: 'secretsRead', doc, known })) : null,
    choose: async () => !(await vs.request({ op: 'secretsChoose', doc })).cancelled,
    forget: async () => void (await vs.request({ op: 'secretsForget', doc })),
  };
}

/** The document as the web's storage knows it, which a Save As changes */
export interface WebDocument {
  doc: string;
  slot: string;
  file: FileSystemFileHandle | null;
}

type Permitted = FileSystemFileHandle & {
  queryPermission?(of: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(of: { mode: 'read' }): Promise<PermissionState>;
};

type Opens = (of: { startIn?: FileSystemFileHandle }) => Promise<FileSystemFileHandle[]>;

const MOST_BYTES = 1 << 20;
const TRIES = 4;
const TRY_AGAIN_MS = 40;

function problemOf(error: unknown): SecretsFileProblem {
  const { name } = error as Error;
  if (name === 'NotFoundError') return 'gone';
  if (name === 'NotReadableError') return 'locked';
  if (name === 'TypeMismatchError') return 'notFile';
  return name === 'NotAllowedError' ? 'permission' : 'denied';
}

type Contents =
  | { state: 'same' | SecretsFileProblem }
  | { state: 'ready'; stamp: string; bytes: Uint8Array };

async function contentsOf(file: File, known?: string): Promise<Contents> {
  const stamp = `${file.lastModified}-${file.size}`;
  if (stamp === known) return { state: 'same' };
  if (file.size > MOST_BYTES) return { state: 'tooLarge' };
  return { state: 'ready', stamp, bytes: new Uint8Array(await file.arrayBuffer()) };
}

/** An editor puts a new file in the old one's place, or holds it for a moment: it's tried again */
async function readHandle(handle: Permitted, known?: string): Promise<Contents> {
  for (let attempt = 1; ; attempt++) {
    try {
      const allowed = await handle.queryPermission?.({ mode: 'read' });
      if (allowed && allowed !== 'granted') return { state: 'permission' };
      return await contentsOf(await handle.getFile(), known);
    } catch (error) {
      const state = problemOf(error);
      if (attempt === TRIES || (state !== 'gone' && state !== 'locked')) return { state };
    }
    await new Promise(resolve => setTimeout(resolve, TRY_AGAIN_MS));
  }
}

/** `now`: asked at the start of each, as another document can be shown before it ends */
export function onWeb(now: () => WebDocument): SecretsFileHost {
  const { showOpenFilePicker }: { showOpenFilePicker?: Opens } = window;
  return showOpenFilePicker ? withHandles(now, showOpenFilePicker.bind(window)) : withFileAlone();
}

function withHandles(now: () => WebDocument, pick: Opens): SecretsFileHost {
  // The page may read it as long as it holds a handle of it
  let held: Permitted | null = null;
  const place = async () => {
    const { doc, slot, file } = now();
    return [doc, await web.saveDestinationOwner(doc, slot, file)] as const;
  };
  const find = async () => {
    // Most documents have none, and need no owner of their own for that
    if (!held && (await web.hasWebSaveDestinations(now().doc)))
      held = (await web.webSaveDestination(...(await place()), SECRETS_KEY)).file;
    return held;
  };
  return {
    file: async () => {
      const handle = await find();
      return handle && { name: handle.name };
    },
    read: async known => {
      const handle = await find();
      return handle && { name: handle.name, ...(await readHandle(handle, known)) };
    },
    choose: async () => {
      const { doc, slot, file } = now();
      // No filter: a file of this kind has no extension that one could name
      const picked = await pick(file ? { startIn: file } : {}).catch((error: Error) => {
        if (error.name === 'AbortError') return null;
        throw error;
      });
      if (!picked) return false;
      const owner = await web.saveDestinationOwner(doc, slot, file);
      await web.keepWebSaveDestination(doc, owner, SECRETS_KEY, picked[0]);
      held = picked[0];
      return true;
    },
    forget: async () => {
      await web.forgetWebSaveDestination(...(await place()), SECRETS_KEY);
      held = null;
    },
    askPermission: async () => void (await held?.requestPermission?.({ mode: 'read' })),
  };
}

function withFileAlone(): SecretsFileHost {
  let held: File | null = null;
  const file = () => held && { name: held.name, isOnlyHeld: true };
  return {
    file: () => Promise.resolve(file()),
    read: async known => {
      const which = file();
      if (!held || !which) return null;
      // A file that was given alone can't be read once it changed
      const read = await contentsOf(held, known).catch(() => ({ state: 'changed' }) as const);
      return { ...which, ...read };
    },
    choose: async () => {
      const [chosen] = (await chooseFilesAlone(false)) ?? [];
      if (chosen) held = chosen;
      return !!chosen;
    },
    forget: () => Promise.resolve(void (held = null)),
  };
}

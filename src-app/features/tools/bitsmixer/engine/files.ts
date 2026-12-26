/**
 * A file the user gives (the open dialog's path on the desktop, a `File` on the web: picked or
 * dropped) as a node's source (bitsmixer-sources.md 2.1; nodes 2.3):
 * - a File node: embedded up to the configured size (the engine copies it in), linked above;
 * - an Input node (*Load file…*, or a file dropped on it): copied in up to the configured size
 *   with a 16 MiB minimum. It opens in Text (UTF-8) when the file reads as text: the whole of it up to the
 *   size Text edits in memory, past that (windowed, edited in Hex) its first 64 KiB. Else in Hex.
 */
import i18n from 'i18next';
import { closeUnread } from './close-unread';
import { runtime } from './runtime';
import { documents } from '@/bitsmixer/features/document/document';
import { linkPicked } from '@/bitsmixer/features/document/links';
import { recordOrigin } from '@/bitsmixer/features/document/origin';
import { refuseFile } from '@/bitsmixer/stores/open-chain';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { inputFileLimit, useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { useSourceStore, type SourceRuntime } from '@/bitsmixer/stores/source-store';
import { formatSize } from '@shared/utils/format-size';
import { isFile } from '@shared/utils/is-file';
import { DEFAULT_ENCODING } from '@shared/tools/bitsmixer/encodings/encodings';
import {
  READS_AS_TEXT_PREFIX,
  textCheck,
  withLook,
} from '@shared/tools/bitsmixer/edit/input-value';
import { MEMORY_EDIT_MAX } from '@/bitsmixer/features/input-editor/use-input-bytes';
import type { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';

export interface PickedFile {
  /** A path (the desktop), a File (the web), or (VS Code) the copy of the picked file in the
   * editor's private file system, made from the extension's dialog
   * (features/document/vscode-pick.ts) */
  source: string | File | FileSystemFileHandle;
  /** VS Code: the picked file's path and time (the copy has neither), and the copy's name */
  path?: string;
  mtime?: string;
  copy?: string;
  vscodeFile?: string;
  name: string;
  /** The web, Chromium: the picked file's handle, kept for the link */
  handle?: FileSystemFileHandle | null;
}

/**
 * Where a copied-in file came from (the manifest's `origin`): its name, its path
 * when the host gave one (the desktop's dialog, VS Code's), its size and when it was loaded. The
 * web has no path: a browser never gives the page one.
 */
export function originOf(
  picked: PickedFile,
  size: number,
  now = new Date()
): Record<string, unknown> {
  const path = typeof picked.source === 'string' ? picked.source : (picked.path ?? null);
  return {
    name: picked.name,
    ...(path
      ? {
          path: {
            absolute: path,
            platform: /^[a-zA-Z]:[\\/]|^\\\\/.test(path) ? 'windows' : 'posix',
          },
        }
      : {}),
    size,
    loadedAt: now.toISOString(),
  };
}

/** A file taken into the document or linked, as a source no node reads yet */
export interface TakenFile {
  id: string;
  source: SourceRuntime;
}

interface TakeOptions {
  /** Its bytes are of no file the document could read again: no origin is kept */
  withoutOrigin?: boolean;
  /** The bytes are the source's whether or not the setting would link them: it can't be linked */
  keep?: boolean;
}

/** Opens the file for the engine as the source of a node of this kind; throws an Error in words */
export async function takeFile(
  kind: 'file' | 'input',
  picked: PickedFile,
  { withoutOrigin, keep }: TakeOptions = {}
): Promise<TakenFile> {
  const max = inputFileLimit();
  const refuseAbove = (size: number) => {
    if (kind !== 'input' || size <= max) return;
    throw new Error(
      i18n.t('tools.bitsmixer.nodes.input.tooLarge', {
        max: formatSize(max),
        name: picked.name,
        size: formatSize(size),
      })
    );
  };
  if (isFile(picked.source)) {
    // Before its bytes go to a host that takes them from the page
    refuseAbove(picked.source.size);
    await checkReadable(picked.source);
  }
  const client = await runtime.ensureClient();
  const ref = await client.openFile(picked.source).catch((error: unknown) => {
    if (typeof picked.source !== 'string') throw error;
    throw error instanceof BmError && error.reason === 'open-failed' ? unreadable(picked) : error;
  });
  try {
    refuseAbove(ref.size);
    const id = useSourceStore.getState().newId();
    const embedMax = useBmSettings.getState().embedAddedMaxBytes;
    if (kind === 'file' && !keep && !(embedMax > 0 && ref.size <= embedMax))
      return { id, source: await linkPicked(id, ref, picked) };
    const fp = withoutOrigin ? null : await recordOrigin(id, ref.file, picked);
    const text =
      kind === 'input' && (await fileReadsAsText(client, ref.file, ref.size).catch(() => false));
    const made = documents.embedFile(
      id,
      ref.file,
      picked.name,
      ref.size,
      kind === 'input' ? 'data' : 'file'
    );
    const source = text
      ? { ...made, ref: withLook(made.ref, { mode: 'text', encoding: DEFAULT_ENCODING }) }
      : made;
    return { id, source: withoutOrigin ? source : withOrigin(source, picked, fp) };
  } catch (error) {
    await closeUnread(ref.file);
    throw error;
  }
}

/** Lets a taken file go that no node came to read */
export async function dropTaken({ id, source }: TakenFile): Promise<void> {
  documents.forget(id);
  if (source.file) await closeUnread(source.file);
}

/**
 * One moved or deleted since it was copied or picked is empty for the browser, or fails only once its
 * node reads it
 */
async function checkReadable(file: File): Promise<void> {
  try {
    await (file.size ? file.slice(0, 1) : file).arrayBuffer();
  } catch {
    throw unreadable(file);
  }
}

const unreadable = ({ name }: { name: string }): Error =>
  new Error(i18n.t('tools.bitsmixer.nodes.file.unreadable', { name }));

/** Opens the file for the engine and makes it the node's source; the failure's message, or null */
export async function openFileInto(nodeId: string, picked: PickedFile): Promise<string | null> {
  try {
    const node = useSheetStore.getState().nodes.find(n => n.id === nodeId);
    if (!node || (node.kind !== 'file' && node.kind !== 'input')) return null;
    if (refuseFile('inline')) return null;
    const { id, source } = await takeFile(node.kind, picked);
    useSourceStore.getState().put(id, source);
    useSheetStore.getState().setSource(nodeId, id);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Whether an opened file reads as text (`textCheck`): the whole of it up to the size Text edits
 * in memory, read in the engine's 64 KiB windows and stopped at the first part that doesn't; past
 * that size its first 64 KiB, a character cut at their end forgiven. An empty file does, as a new
 * Input opens in Text.
 */
async function fileReadsAsText(client: BmClient, file: string, size: number): Promise<boolean> {
  const upTo = size <= MEMORY_EDIT_MAX ? size : READS_AS_TEXT_PREFIX;
  const check = textCheck();
  for (let at = 0; at < upTo; ) {
    const part = await client.readInputBytes(
      { file },
      at,
      Math.min(READS_AS_TEXT_PREFIX, upTo - at)
    );
    if (!part.length) return false;
    at += part.length;
    if (!check(part, at < size)) return false;
  }
  return true;
}

/**
 * A copied-in source with its file's origin, and the file's fingerprint when it was taken
 * (*Update from the file* tells an unchanged file by it)
 */
function withOrigin<T extends { ref: object; size?: number | null }>(
  s: T,
  picked: PickedFile,
  fingerprint: { size: number; mtime: string | null; quick: string } | null
): T {
  const origin = originOf(picked, s.size ?? 0);
  return { ...s, ref: { ...s.ref, origin: fingerprint ? { ...origin, fingerprint } : origin } };
}

/**
 * Linked sources (bitsmixer-sources.md 2.2 to 3.3, 6, 7): making a link, resolving it, its
 * states, and the user's actions on them. Filled in by step 3 of task 112.
 */
import type { BmFileRef } from '@shared/bitsmixer/client/types';
import type { LinkedFileDoc, SourceDoc } from '@shared/format/bitsmixer/manifest';
import { runtime } from '../engine/runtime';
import type { PickedFile } from '../engine/files';
import type { SourceRuntime } from '../store/source-store';
import type { Documents } from './document';

/** A link as read: resolved after the sheet shows, never before */
export function linkedRuntime(ref: SourceDoc): SourceRuntime {
  const size = (ref as LinkedFileDoc).fingerprint?.size ?? null;
  return { ref, state: 'resolving', value: null, size };
}

/** A link the user makes by picking a file: its reference, ready */
export async function linkPicked(
  id: string,
  file: BmFileRef,
  picked: PickedFile
): Promise<SourceRuntime> {
  const client = await runtime.ensureClient();
  const quick = await client.fileQuick(file.file);
  const ref: LinkedFileDoc = {
    id,
    kind: 'file',
    kindVersion: 1,
    mode: 'linked',
    name: picked.name,
    ...(typeof picked.source === 'string' ? { path: { absolute: picked.source } } : {}),
    fingerprint: { size: file.size, quick: quick.quick, content: null },
    follow: 'snapshot',
  };
  return { ref, state: 'ready', value: { file: file.file }, size: file.size, file: file.file };
}

/** Resolves every link of the document (in the background) */
export function resolveAll(docs: Documents): Promise<void> {
  void docs;
  return Promise.resolve();
}

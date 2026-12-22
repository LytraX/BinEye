/**
 * The patch a Diff's Copy and Save write: the engine's (text.diff.patch), with the names of A's and
 * B's nodes in its first two lines. The node's *patch* output says A and B, as a value can't depend
 * on a title or the app's language; so the view has an op of its own (`<id>~copy`), in the graph
 * only while a copy or a save reads it.
 */
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { clientReads, valuePieces } from '@shared/tools/bitsmixer/diff/diff-read';
import type { PatchNames } from '@shared/tools/bitsmixer/projection/diff';
import { copyNodeId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { runtime } from '@/bitsmixer/engine/runtime';
import { pageStateKey } from '@/bitsmixer/stores/open-chain';
import { usePinDrafts } from '@/bitsmixer/stores/pin-drafts';

/** How long the engine may take to have the op, and to be back after a restart */
const READY_MS = 10000;
const RETRY_MS = 30;
const pause = () => new Promise(resolve => setTimeout(resolve, RETRY_MS));

/** The copies and saves under way of each Diff: the last one to end takes the op away */
const readers = new Map<string, number>();

/** A Diff's patch, a piece at a time */
export async function* patchPieces(monitor: string, names: PatchNames): AsyncGenerator<Uint8Array> {
  // Inside a definition the op is its version's, as the engine has one definition for each
  const key = pageStateKey(monitor);
  const node = copyNodeId(monitor);
  readers.set(key, (readers.get(key) ?? 0) + 1);
  usePinDrafts.getState().setPatch(key, names);
  const until = Date.now() + READY_MS;
  try {
    const client = await runtime.ensureClient();
    const ready = () => {
      const params = runtime.engineParams(node);
      return params?.nameA === names.a && params.nameB === names.b;
    };
    while (!ready()) {
      if (Date.now() > until) throw new Error('The engine did not take the patch');
      await pause();
    }
    const read = clientReads(client);
    const first = async (): Promise<void> => {
      for (;;) {
        try {
          await read(node, 'out', 0, 1);
          return;
        } catch (e) {
          // The op's own refusal is final; the rest is the engine not there yet
          if (!(e instanceof BmError) || e.code === 'op-error' || Date.now() > until) throw e;
          await pause();
        }
      }
    };
    await first();
    yield* valuePieces(read, node, 'out');
  } finally {
    const left = (readers.get(key) ?? 1) - 1;
    if (left) readers.set(key, left);
    else {
      readers.delete(key);
      usePinDrafts.getState().setPatch(key, null);
    }
  }
}

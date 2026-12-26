/**
 * The error page's *Start with an empty session*: neither tool's document opens at the next start.
 * Part of the start's bundle, so none of BitsMixer's document code: only its session record's.
 */
import { startEmptyAfterCrash } from '@/words/stores/persistence';
import { putDocumentAside } from '@features/tools/bitsmixer/features/document/session-record';
import { flushHostStorage } from '@utils/store/host-storage';

/** Resolves when what the next start reads is written; one tool's failure doesn't keep the other's */
export async function startEmpty(): Promise<void> {
  const done = await Promise.allSettled([
    (async () => startEmptyAfterCrash())(),
    putDocumentAside(),
  ]);
  for (const one of done)
    if (one.status === 'rejected') console.error('Could not put a document aside', one.reason);
  await flushHostStorage();
}

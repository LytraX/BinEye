/** The documents used last, as an agent's server asks for them (`list_recent`, `open_recent`) */
import type { RecentAnswer } from '@shared/mcp/app/messages';
import { freshRecentList, isMissing, lookForRecent } from '@features/recent/recent-documents';
import { inTime } from '@utils/in-time';

/** How long the files are looked for: a folder that sleeps is told as it was known */
const LOOK_ALL_MS = 500;
/** The same for the one that is to be opened */
const LOOK_ONE_MS = 4000;

export async function recentAnswer(id?: string): Promise<RecentAnswer> {
  const { keep, documents } = freshRecentList();
  const asked = documents.filter(one => id === undefined || one.id === id);
  await inTime(lookForRecent(asked), id === undefined ? LOOK_ALL_MS : LOOK_ONE_MS);
  return {
    keep,
    documents: asked.map(one => {
      return { ...one, ...(isMissing(one) ? { missing: true as const } : {}) };
    }),
  };
}

/** The documents used last, as an agent's server asks for them (`list_recent`, `open_recent`) */
import type { RecentAnswer } from '@shared/mcp/app/messages';
import {
  freshRecentList,
  isMissing,
  lookForRecent,
  lookToOpen,
} from '@features/recent/recent-documents';
import { inTime } from '@utils/in-time';

/** How long the files are looked for: a folder that sleeps is told as it was known */
const LOOK_MS = 500;

export async function recentAnswer(id?: string): Promise<RecentAnswer> {
  const { keep, documents } = freshRecentList();
  const one = documents.find(each => each.id === id);
  if (one) {
    const found = await lookToOpen(one);
    const state =
      found === 'there' ? {} : { [found === 'missing' ? 'missing' : 'unread']: true as const };
    return { keep, documents: [{ ...one, ...state }] };
  }
  if (id !== undefined) return { keep, documents: [] };
  await inTime(lookForRecent(documents), LOOK_MS);
  return {
    keep,
    documents: documents.map(each => {
      return { ...each, ...(isMissing(each) ? { missing: true as const } : {}) };
    }),
  };
}

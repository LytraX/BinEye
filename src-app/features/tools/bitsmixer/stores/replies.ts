/**
 * What came back for each Request, by its node's id: an id of its own in the whole document, as a
 * Save's is. Beside the sheet, so that a reply is no step of undo and a send changes no document;
 * it goes with the document and with the page.
 */
import { create } from 'zustand';
import type { HttpReply } from '@shared/format/bitsmixer/request';
import type { KeptCookie } from '@shared/tools/bitsmixer/reply-cookies';
import type { ReplyValues } from '@shared/tools/bitsmixer/projection/request-graph';
import type { RequestError, RequestProgress } from '@shared/tools/bitsmixer/requests';

export interface KeptReply {
  reply: HttpReply;
  /** As the engine gets them */
  values: ReplyValues;
  /** For the next request */
  cookies: readonly KeptCookie[];
  /** What was sent, to say that the node has changed since (`requestKey`) */
  key: string;
}

/** One that is under way: also while the user is asked about it */
export interface Sending {
  id: string;
  state: 'asking' | RequestProgress['state'];
  done: number;
  total?: number;
  since: number;
  cancel: () => void;
}

export interface RequestFacts {
  sending?: Sending;
  kept?: KeptReply;
  /** Why the last try brought nothing; the reply before it stays */
  error?: RequestError;
}

interface RepliesState {
  byNode: Readonly<Record<string, RequestFacts>>;
}

export const useReplies = create<RepliesState>(() => ({ byNode: {} }));

const NONE: RequestFacts = {};
export const factsOf = (node: string): RequestFacts => useReplies.getState().byNode[node] ?? NONE;
export const useRequestFacts = (node: string): RequestFacts =>
  useReplies(s => s.byNode[node] ?? NONE);

export const replyOf = (node: string): ReplyValues | undefined => factsOf(node).kept?.values;

export const setFacts = (node: string, facts: RequestFacts): void =>
  useReplies.setState(({ byNode }) => ({ byNode: { ...byNode, [node]: facts } }));

/** Another document: what is under way is cancelled, and its answer has nowhere to go */
export function clearReplies(): void {
  for (const { sending } of Object.values(useReplies.getState().byNode)) sending?.cancel();
  useReplies.setState({ byNode: {} });
}

/** The replies alone: a send's progress changes nothing of a sheet */
export const repliesKept = ({ byNode }: RepliesState): string =>
  Object.entries(byNode)
    .map(([node, { kept }]) => (kept ? `${node} ${kept.reply.sentAt}` : ''))
    .join();

/**
 * What came back for each Request, by its node's id: an id of its own in the whole document, as a
 * Save's is. Beside the sheet, so that a reply is no step of undo: what the document keeps of it is
 * put into what is written (features/document/kept-replies.ts).
 */
import { create } from 'zustand';
import type { HttpReply } from '@shared/format/bitsmixer/request';
import type { StoredReply, UnreadReply } from '@shared/format/bitsmixer/stored-reply';
import type { KeptCookie } from '@shared/tools/bitsmixer/reply-cookies';
import type { ReplyValues } from '@shared/tools/bitsmixer/projection/request-graph';
import type { RequestLack, RowsPort } from '@shared/tools/bitsmixer/projection/request-build';
import type { RequestError, RequestProgress } from '@shared/tools/bitsmixer/requests';
import type { ReplyToStore } from '@shared/tools/bitsmixer/stored-reply';
import type { SourceRuntime } from './source-store';

export interface KeptReply {
  reply: HttpReply;
  /** As the engine gets them */
  values: ReplyValues;
  /** For the next request */
  cookies: readonly KeptCookie[];
  /** What was sent, to say that the node has changed since (`requestKey`) */
  key: string;
  /** What the document can keep of it; absent when that is nothing, as of a covered one */
  toStore?: ReplyToStore;
  /** It was read from the document, with the bytes that its source has after the body */
  stored?: { record: StoredReply; rest: Uint8Array };
}

/** The source that the document has for it */
export interface SavedReply {
  source: string;
  /** Absent when the document names one that it doesn't have */
  runtime?: SourceRuntime;
  /** Why nothing can be shown of it */
  unread?: UnreadReply;
}

/** One that is under way: also while the user is asked about it */
export interface Sending {
  id: string;
  state: 'values' | 'asking' | RequestProgress['state'];
  done: number;
  total?: number;
  since: number;
  cancel: () => void;
}

/** What is missing for one to be sent. `covered`: a record with a secret in it; `host`: one that sends */
export type Lack = RequestLack | { kind: 'covered'; port: RowsPort } | { kind: 'host' };

/** Why one wasn't sent that a press would have sent; `name`: the one in front, as the press had it */
export type NotSent =
  | { why: 'status'; name: string; status: number }
  | { why: 'noReply' | 'cancelled' | 'notSent'; name: string }
  | { why: 'lack'; lack: Lack }
  | { why: 'sheet' };

export interface RequestFacts {
  sending?: Sending;
  kept?: KeptReply;
  saved?: SavedReply;
  /** Why the last try brought nothing; the reply before it stays */
  error?: RequestError;
  /** Or why the last press didn't send it; the reply before it stays too */
  notSent?: NotSent;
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

/** Nothing is left of what came back for a Request; the one under way goes on */
export const forgetReply = (node: string): void => {
  const { sending } = factsOf(node);
  setFacts(node, sending ? { sending } : {});
};

const placeOf = (body: ReplyValues['body']): string =>
  body && 'entry' in body ? `${body.entry.doc} ${body.entry.name}` : '';

/** The replies alone, and where the engine reads them: a send's progress changes nothing of a sheet */
export const repliesKept = ({ byNode }: RepliesState): string =>
  Object.entries(byNode)
    .map(([node, { kept }]) =>
      kept ? `${node} ${kept.reply.sentAt} ${placeOf(kept.values.body)}` : ''
    )
    .join();

let untilWritten = (): Promise<unknown> => Promise.resolve();
/** Files of a reply that are being copied into the document stay open until that is over */
export const whenWritten = (): Promise<unknown> => untilWritten();
export function onWritten(wait: typeof untilWritten): void {
  untilWritten = wait;
}

/**
 * Sends a Request: by the press of its Send and by nothing else. An edit, a run of the sheet, Open,
 * undo and paste never come here.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import { base64ToBytes } from '@shared/utils/base64';
import { bytesToHex } from '@shared/utils/hex';
import type { HttpReply, ReplyStep } from '@shared/format/bitsmixer/request';
import { builtRequest, type RequestWires } from '@shared/tools/bitsmixer/projection/request-build';
import { requestGoal } from '@shared/tools/bitsmixer/projection/request-own';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { replyOwner, replyPartId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { cookieBytes, cookiesAfter, type KeptCookie } from '@shared/tools/bitsmixer/reply-cookies';
import type { ReplyValues } from '@shared/tools/bitsmixer/projection/request-graph';
import type { BmEdge, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  BODY_PIECE,
  isRequestRefused,
  requests,
  sendRequest,
  type ReplyPart,
  type RequestProgress,
  type SendRequest,
} from '@shared/tools/bitsmixer/requests';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { closeUnread } from '@/bitsmixer/engine/close-unread';
import { runtime } from '@/bitsmixer/engine/runtime';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import {
  cookiesName,
  coversInto,
  namesText,
  secretNames,
} from '@/bitsmixer/features/secrets/covers';
import { factsOf, setFacts, useReplies, type RequestFacts } from '@/bitsmixer/stores/replies';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { allSheets, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { askToSend } from './ask-to-send';
import { headerRecord, replyRecord } from '@shared/tools/bitsmixer/reply-record';
import { lackOf, readWires } from './request-wires';
import { linkedFiles, openDocument, tellOwn } from './tell-own';

/** What a reply is a reply to: another one means that the request changed since */
export function requestKey(node: RequestNode, edges: readonly BmEdge[]): string {
  const into = edges.filter(({ to }) => to.node === node.id);
  const isWired = (port: string) => into.some(({ to }) => to.port === port);
  const body = into.find(({ to }) => to.port === 'body')?.from ?? null;
  const wires: RequestWires = { has: isWired, isWired, body, rows: {} };
  const { options: _options, ...request } = builtRequest(node, wires);
  void _options;
  return JSON.stringify([request, into.map(({ from, to }) => [from, to.port])]);
}

function requestNode(id: string): RequestNode | undefined {
  const node = useSheetStore.getState().nodes.find(n => n.id === id);
  return isRequestNode(node) ? node : undefined;
}

/** From this size on a part is a file for the engine, and no text in its graph */
const FILE_FROM = 64 << 10;
/**
 * What is covered is never on the disk: it's only ever that text, two letters a byte. The engine takes
 * a graph of 16 MiB at most, which a body and all of its reply fit into
 */
const TEXT_MOST = 2 << 20;

const ALL = ['body', 'headers', 'reply', 'cookies', 'raw'] as const;

/** It has a secret that came back, or cookies. Without a name it's a cookie that a redirect set */
const isCoveredStep = ({ covered, raw }: ReplyStep): boolean =>
  covered !== undefined || !!raw.covered?.length;

function coveredOf(reply: HttpReply, cookies: readonly KeptCookie[]): ReplyValues['covered'] {
  const own = ALL.filter(
    part =>
      reply.covered !== undefined ||
      (part === 'cookies' && cookies.length) ||
      (part === 'raw' && reply.raw.covered?.length)
  );
  return reply.redirects?.some(isCoveredStep) ? [...own, 'redirects'] : own;
}

/** The reply's parts, as its ports give them */
const valuesOf = (reply: HttpReply, parts: Parts, cookies: readonly KeptCookie[]): ReplyValues => ({
  ...parts,
  cookies: { hex: bytesToHex(cookieBytes(cookies)), valueType: 'text' },
  covered: coveredOf(reply, cookies),
  status: reply.status,
  headers: JSON.stringify(headerRecord(reply.headers)),
  reply: JSON.stringify(replyRecord(reply)),
});

interface OfReply {
  id: string;
  part?: ReplyPart;
}

function gone({ part }: OfReply, answer: object | null | undefined): Error {
  const why = answer && isRequestRefused(answer) ? answer.refused : 'no host';
  return new Error(`the reply's ${JSON.stringify(part ?? 'body')}: ${why}`);
}

/** All the bytes of a part */
async function readPieces(of: OfReply, size: number): Promise<Uint8Array> {
  const all = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += BODY_PIECE) {
    const length = Math.min(BODY_PIECE, size - offset);
    const piece = await requests({ op: 'body', ...of, offset, length });
    const bytes = piece && !isRequestRefused(piece) ? base64ToBytes(piece.base64) : null;
    if (!bytes) throw gone(of, piece);
    all.set(bytes, offset);
  }
  return all;
}

/** Its body, or all of it as it came; undefined: it's covered, and too large for that */
async function readPart(
  of: OfReply,
  size: number,
  isCovered: boolean
): Promise<BmInputValue | undefined> {
  if (isCovered && size > TEXT_MOST) return undefined;
  if (!isCovered && size >= FILE_FROM) {
    const opened = await requests({ op: 'file', ...of });
    if (!opened || isRequestRefused(opened)) throw gone(of, opened);
    return { file: opened.file };
  }
  return { hex: bytesToHex(await readPieces(of, size)) };
}

/** Each redirect as it came, or nothing when they are too large together: none of it is a file */
async function readRedirects(
  id: string,
  redirects: readonly ReplyStep[] = []
): Promise<string | undefined> {
  if (redirects.reduce((size, { raw }) => size + raw.size, 0) > TEXT_MOST) return undefined;
  const lines: string[] = [];
  for (const [redirect, { raw }] of redirects.entries())
    lines.push(bytesToHex(await readPieces({ id, part: { redirect } }, raw.size)));
  return lines.join('\n');
}

type Parts = Pick<ReplyValues, 'body' | 'raw' | 'redirects'>;

function closeFiles({ body, raw }: Parts = {}): void {
  for (const value of [body, raw]) if (value && 'file' in value) void closeUnread(value.file);
}

async function readParts(id: string, reply: HttpReply): Promise<Parts> {
  const redirects = await readRedirects(id, reply.redirects);
  const body = await readPart({ id }, reply.size, reply.covered !== undefined);
  try {
    const raw = await readPart({ id, part: 'raw' }, reply.raw.size, isCoveredStep(reply));
    return { ...(body && { body }), ...(raw && { raw }), redirects };
  } catch (error) {
    closeFiles({ body });
    throw error;
  }
}

useReplies.subscribe(({ byNode }, { byNode: before }) => {
  if (byNode === before) return;
  for (const [node, { kept }] of Object.entries(before))
    if (kept !== byNode[node]?.kept) closeFiles(kept?.values);
});

/** A Request that is on no sheet any more sends nothing. Its reply stays, for an undo */
function cancelGone(): void {
  const going = Object.entries(useReplies.getState().byNode).filter(([, { sending }]) => sending);
  if (!going.length) return;
  const here = new Set(allSheets().flatMap(({ nodes }) => nodes.map(({ id }) => id)));
  for (const [node, { sending }] of going) if (!here.has(node)) sending?.cancel();
}
// Another sheet is shown in more than one step: looked at once they are over
useSheetStore.subscribe(({ nodes }, before) => {
  if (nodes !== before.nodes) queueMicrotask(cancelGone);
});
useSheetsStore.subscribe(() => queueMicrotask(cancelGone));

/** The secrets that go into it, by what the engine has them by: what the host may find in its values */
function secretsOf(request: string): {
  secrets: Record<string, string>;
  cookies: string[];
  /** The Requests that cookies are of, by the name they go under */
  from: ReadonlyMap<string, string>;
} {
  const { nodes } = useSheetStore.getState();
  const ids = coversInto(request);
  const from = new Map<string, string>();
  for (const id of ids) {
    const node = nodes.find(n => n.id === replyOwner(id));
    if (node) from.set(cookiesName(node), nodeTitle(node));
  }
  return {
    secrets: Object.fromEntries(ids.map(id => [id, namesText(secretNames([id]))])),
    cookies: ids.filter(id => id === replyPartId(replyOwner(id) ?? '', 'replyCookies')),
    from,
  };
}

/** Where the request went at first: what was wired in without a server is for this one */
const firstHost = ({ redirects, address }: HttpReply): string =>
  new URL(redirects?.[0]?.address ?? address).hostname;

/** `from`: the window of the button, where its question is asked */
export async function send(node: string, from: Window): Promise<void> {
  flushInputs();
  const typed = requestNode(node);
  const before = factsOf(node);
  if (!typed || before.sending || lackOf(typed)) return;
  const id = crypto.randomUUID();
  const control = new AbortController();
  const since = performance.now();
  const sending = {
    id,
    state: 'connecting',
    done: 0,
    since,
    cancel: () => control.abort(),
  } as const;
  const isOurs = () => factsOf(node).sending?.id === id;
  const settle = (facts: RequestFacts) => {
    if (isOurs()) setFacts(node, facts);
  };
  setFacts(node, { ...before, sending });
  let hasReply = false;
  try {
    const key = requestKey(typed, useSheetStore.getState().edges);
    await runtime.whenSynced(control.signal);
    const wires = await readWires(typed);
    const { secrets, cookies: given, from: cookiesFrom } = secretsOf(node);
    const call: Omit<SendRequest, 'op'> = {
      id,
      ...openDocument(),
      request: builtRequest(typed, wires),
      secrets,
      ...(given.length && { cookies: given }),
      files: linkedFiles(requestGoal(currentSheet(), typed).sources),
    };
    await tellOwn();
    const onProgress = ({ state, done, total }: RequestProgress) =>
      settle({ ...before, sending: { ...sending, state, done, total } });
    let answer: SendRequest['answer'];
    for (;;) {
      const result = await sendRequest(
        { ...call, ...(answer && { answer }) },
        { onProgress, signal: control.signal }
      );
      if (!result || !isOurs()) return settle(before);
      if ('error' in result) return settle({ kept: before.kept, error: result.error });
      if ('reply' in result) {
        const { reply } = result;
        hasReply = true;
        const parts = await readParts(id, reply);
        if (!isOurs()) return closeFiles(parts);
        const host = firstHost(reply);
        const came = wires.cookies.map(one => (one.host ? one : { ...one, host }));
        const cookies = cookiesAfter(came, reply.cookies);
        const values = valuesOf(reply, parts, cookies);
        return settle({ kept: { reply, values, cookies, key } });
      }
      settle({ ...before, sending: { ...sending, state: 'asking' } });
      const allow = await askToSend(result.ask, cookiesFrom, from);
      // Not sent: all is as it was before the press
      if (!allow) return settle(before);
      answer = { question: result.ask.id, allow };
    }
  } catch (error) {
    const isCancelled = control.signal.aborted;
    if (!isCancelled) console.warn(error);
    const code = isCancelled ? 'cancelled' : 'failed';
    settle({ kept: before.kept, error: { code, wasSent: hasReply } });
  } finally {
    void requests({ op: 'drop', id });
  }
}

export const cancelSend = (node: string): void => factsOf(node).sending?.cancel();

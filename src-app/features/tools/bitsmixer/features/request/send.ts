/**
 * Sends a Request: by the press of its Send and by nothing else. An edit, a run of the sheet, Open,
 * undo and paste never come here.
 */
import { isRequestNode } from '@shared/tools/bitsmixer/projection/request';
import { base64ToBytes } from '@shared/utils/base64';
import { bytesToHex } from '@shared/utils/hex';
import type { HttpReply, ReplyHeader } from '@shared/format/bitsmixer/request';
import { builtRequest, type RequestWires } from '@shared/tools/bitsmixer/projection/request-build';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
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
  type RequestError,
  type RequestProgress,
  type SendRequest,
} from '@shared/tools/bitsmixer/requests';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { closeUnread } from '@/bitsmixer/engine/close-unread';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import {
  cookiesName,
  coversInto,
  namesText,
  secretNames,
} from '@/bitsmixer/features/secrets/covers';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { factsOf, setFacts, useReplies, type RequestFacts } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { askToSend } from './ask-to-send';
import { lackOf, readWires } from './request-wires';
import { tellOwn } from './tell-own';
import { trialHost } from './trial-host';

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

/** A name that came twice is a list */
function headerRecord(headers: readonly ReplyHeader[]): Record<string, string | string[]> {
  const all = new Map<string, string[]>();
  for (const { name, value, isCovered } of headers)
    if (!isCovered) all.set(name, [...(all.get(name) ?? []), value]);
  return Object.fromEntries(
    [...all].map(([name, [first, ...more]]) => [name, more.length ? [first, ...more] : first])
  );
}

/** From this size on a body is a file for the engine, and no text in its graph */
const FILE_FROM = 64 << 10;
/**
 * What has a secret in it is never on the disk, and all of a reply has its cookies in it: it's only
 * ever that text, two letters a byte. The desktop's engine takes a graph of 16 MiB at most, which a
 * body and all of its reply fit into; the one in WebAssembly has no memory for 48 MiB
 */
const textMost = (): number => (hasDesktopHost() ? 2 : 32) << 20;

const ALL = ['body', 'headers', 'reply', 'cookies', 'raw'] as const;

function coveredOf(reply: HttpReply, cookies: readonly KeptCookie[]): ReplyValues['covered'] {
  // Also without a name: then it's a cookie that a redirect set
  if (reply.covered !== undefined) return ALL;
  return ALL.filter(
    part => (part === 'cookies' && cookies.length) || (part === 'raw' && reply.raw.covered?.length)
  );
}

/** The reply's parts, as its ports give them */
function valuesOf(
  reply: HttpReply,
  body: BmInputValue | undefined,
  raw: BmInputValue | undefined,
  cookies: readonly KeptCookie[]
): ReplyValues {
  const { status, reason, http, size, sentAt, tookMs, times } = reply;
  const { address, ip, redirects, request } = reply;
  const headers = headerRecord(reply.headers);
  return {
    ...(body && { body }),
    ...(raw && { raw }),
    cookies: { hex: bytesToHex(cookieBytes(cookies)), valueType: 'text' },
    covered: coveredOf(reply, cookies),
    status,
    headers: JSON.stringify(headers),
    reply: JSON.stringify({
      status,
      reason,
      http,
      address,
      ...(ip && { ip }),
      sentAt: new Date(sentAt).toISOString(),
      tookMs,
      times,
      size,
      headers,
      ...(redirects && { redirects }),
      request: { method: request.method, address: request.address },
    }),
  };
}

/** Its body, or all of it as it came */
async function readBytes(
  { id, part }: { id: string; part?: 'raw' },
  size: number,
  win: unknown
): Promise<BmInputValue | null> {
  const all = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += BODY_PIECE) {
    const length = Math.min(BODY_PIECE, size - offset);
    const piece = await requests({ op: 'body', id, part, offset, length }, win);
    const bytes = piece && !isRequestRefused(piece) ? base64ToBytes(piece.base64) : null;
    if (!bytes) return null;
    all.set(bytes, offset);
  }
  return { hex: bytesToHex(all) };
}

/** Undefined: it's too large for that */
async function readBody(
  id: string,
  reply: HttpReply,
  win: unknown
): Promise<BmInputValue | null | undefined> {
  if (reply.covered !== undefined && reply.size > textMost()) return undefined;
  if (reply.size >= FILE_FROM && reply.covered === undefined) {
    const opened = await requests({ op: 'file', id }, win);
    return opened && !isRequestRefused(opened) ? { file: opened.file } : null;
  }
  return readBytes({ id }, reply.size, win);
}

const fileOf = (facts: RequestFacts | undefined): string | undefined => {
  const body = facts?.kept?.values.body;
  return body && 'file' in body ? body.file : undefined;
};
useReplies.subscribe(({ byNode }, { byNode: before }) => {
  if (byNode === before) return;
  for (const [node, facts] of Object.entries(before)) {
    const file = fileOf(facts);
    if (file && fileOf(byNode[node]) !== file) void closeUnread(file);
  }
});

const FAILED: RequestError = { code: 'failed', wasSent: false };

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
  try {
    const win = trialHost(node);
    const { docId: doc, path } = useDocStore.getState();
    const key = requestKey(typed, useSheetStore.getState().edges);
    const wires = await readWires(typed);
    const { secrets, cookies: given, from: cookiesFrom } = secretsOf(node);
    const call: Omit<SendRequest, 'op'> = {
      id,
      doc,
      docPath: path ?? '',
      request: builtRequest(typed, wires),
      secrets,
      ...(given.length && { cookies: given }),
      files: [],
    };
    await tellOwn();
    const onProgress = ({ state, done, total }: RequestProgress) =>
      settle({ ...before, sending: { ...sending, state, done, total } });
    let answer: SendRequest['answer'];
    for (;;) {
      const result = await sendRequest(
        { ...call, ...(answer && { answer }) },
        { onProgress, signal: control.signal },
        win
      );
      if (!result || !isOurs()) return settle(before);
      if ('error' in result) return settle({ kept: before.kept, error: result.error });
      if ('reply' in result) {
        const { reply } = result;
        const body = await readBody(id, reply, win);
        const isRaw = reply.raw.size <= textMost();
        const raw = isRaw && (await readBytes({ id, part: 'raw' }, reply.raw.size, win));
        void requests({ op: 'drop', id }, win);
        if (body === null || raw === null)
          return settle({ kept: before.kept, error: { ...FAILED, wasSent: true } });
        const host = firstHost(reply);
        const came = wires.cookies.map(one => (one.host ? one : { ...one, host }));
        const cookies = cookiesAfter(came, reply.cookies);
        const values = valuesOf(reply, body, raw || undefined, cookies);
        return settle({ kept: { reply, values, cookies, key } });
      }
      settle({ ...before, sending: { ...sending, state: 'asking' } });
      const allow = await askToSend(result.ask, cookiesFrom, from);
      // Not sent: all is as it was before the press
      if (!allow) return settle(before);
      answer = { question: result.ask.id, allow };
    }
  } catch (error) {
    console.warn(error);
    settle({ kept: before.kept, error: FAILED });
  }
}

export const cancelSend = (node: string): void => factsOf(node).sending?.cancel();

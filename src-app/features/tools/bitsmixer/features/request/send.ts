/**
 * Sends one Request: by a press of Send (`press.ts`) and by nothing else. An edit, a run of the sheet,
 * Open, undo and paste never come here.
 */
import { sentNames } from '@shared/tools/bitsmixer/projection/request';
import { base64ToBytes } from '@shared/utils/base64';
import { bytesToHex } from '@shared/utils/hex';
import { sha256 } from '@shared/format/bitsmixer/sha256';
import type { HttpReply, ReplyStep } from '@shared/format/bitsmixer/request';
import { builtRequest, type RequestWires } from '@shared/tools/bitsmixer/projection/request-build';
import { requestGoal } from '@shared/tools/bitsmixer/projection/request-own';
import type { BmInputValue } from '@shared/tools/bitsmixer/client/types';
import { replyOwner, replyPartId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { cookieBytes, cookiesAfter, type KeptCookie } from '@shared/tools/bitsmixer/reply-cookies';
import type { ReplyValues } from '@shared/tools/bitsmixer/projection/request-graph';
import type { PortRef } from '@shared/domain/edges';
import type { BmSheet, RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { templatePortId, templateSlotOf } from '@shared/tools/bitsmixer/projection/template';
import { isNamedWire, variableInto, withNames } from '@shared/tools/bitsmixer/projection/variables';
import {
  BODY_PIECE,
  isRequestRefused,
  requests,
  sendRequest,
  type ReplyPart,
  type RequestProgress,
  type SendRequest,
} from '@shared/tools/bitsmixer/requests';
import { replyToStore } from '@shared/tools/bitsmixer/stored-reply';
import { closeUnread } from '@/bitsmixer/engine/close-unread';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import {
  cookiesName,
  coversInto,
  namesText,
  secretNames,
} from '@/bitsmixer/features/secrets/covers';
import {
  factsOf,
  setFacts,
  useReplies,
  whenWritten,
  type KeptReply,
  type NotSent,
  type RequestFacts,
} from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { allSheets, useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { askToSend } from './ask-to-send';
import { headerRecord, replyRecord } from '@shared/tools/bitsmixer/reply-record';
import { prepare, type Prepared } from './prepare';
import { Missing } from './request-wires';
import { linkedFiles, openDocument, tellOwn } from './tell-own';

/** How `requestKey` is made: one of another way compares with none */
const KEY_VERSION = '1:';
type Sheet = Pick<BmSheet, 'nodes' | 'edges' | 'variables'>;
const keys = new WeakMap<RequestNode, { wired: string; key: string }>();

/** What a reply is a reply to: another one means that the request changed since */
export function requestKey(node: RequestNode, given: Sheet): string {
  const into = wiredInto(node, given);
  const wired = JSON.stringify(into);
  const known = keys.get(node);
  if (known?.wired === wired) return known.key;
  const key = `${KEY_VERSION}${sha256(new TextEncoder().encode(sentText(node, into)))}`;
  keys.set(node, { wired, key });
  return key;
}

/** Whether the Request would send what this is the key of. A key that can't be compared says nothing */
export const isSameRequest = (key: string, node: RequestNode, sheet: Sheet): boolean =>
  !key.startsWith(KEY_VERSION) || key === requestKey(node, sheet);

interface WiredIn {
  port: string;
  from: PortRef;
  /** A variable's, which is known as a typed one is */
  text?: string;
  /** The name of the secret that a variable is: another environment can have another one */
  secret?: string;
}

/** What is wired into it, and the variables that it's sent with by name */
function wiredInto(node: RequestNode, given: Sheet): WiredIn[] {
  const sheet = withNames(given);
  const sent = new Set(sentNames(node).map(templatePortId));
  return sheet.edges
    .filter(edge => edge.to.node === node.id && (!isNamedWire(edge) || sent.has(edge.to.port)))
    .map(({ from, to }) => {
      const { text, secret } = variableInto(sheet, to) ?? {};
      return { port: to.port, from, text, secret };
    });
}

function sentText(node: RequestNode, into: readonly WiredIn[]): string {
  const at = (port: string) => into.find(wire => wire.port === port);
  const isWired = (port: string) => !!at(port);
  const wires: RequestWires = {
    has: isWired,
    isWired,
    textOf: port => at(port)?.text,
    body: at('body')?.from ?? null,
    rows: {},
  };
  const { options: _options, ...request } = builtRequest(node, wires);
  void _options;
  // A variable's text is in the request already, where its name was: another name sends the same
  const others = into.filter(({ port, text }) => text === undefined || !templateSlotOf(port));
  return JSON.stringify([
    request,
    others.map(({ port, from, text, secret }) => [
      text ?? (secret === undefined ? from : { secret }),
      port,
    ]),
  ]);
}

/** From this size on a part is a file for the engine, and no text in its graph */
const FILE_FROM = 64 << 10;
/**
 * What is covered is never on the disk: it's only ever that text, two letters a byte. The engine takes
 * a graph of 16 MiB at most, which a body and all of its reply fit into
 */
const TEXT_MOST = 2 << 20;

const ALL = ['body', 'headers', 'reply', 'cookies', 'raw'] as const;

/**
 * It has a secret that came back, or cookies. Without a name it's a cookie that the reply or a
 * redirect set
 */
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
): Promise<Uint8Array[] | undefined> {
  if (redirects.reduce((size, { raw }) => size + raw.size, 0) > TEXT_MOST) return undefined;
  const all: Uint8Array[] = [];
  for (const [redirect, { raw }] of redirects.entries())
    all.push(await readPieces({ id, part: { redirect } }, raw.size));
  return all;
}

type Parts = Pick<ReplyValues, 'body' | 'raw' | 'redirects'>;

async function closeFiles({ body, raw }: Parts = {}): Promise<void> {
  const files = [body, raw].flatMap(value => (value && 'file' in value ? value.file : []));
  if (!files.length) return;
  await whenWritten();
  for (const file of files) void closeUnread(file);
}

interface ReadParts {
  parts: Parts;
  /** For the document: what was before the body, and the redirects */
  around: Parameters<typeof replyToStore>[1];
}

async function readParts(id: string, reply: HttpReply): Promise<ReadParts> {
  const redirects = await readRedirects(id, reply.redirects);
  const isCovered = isCoveredStep(reply);
  const head = await readPieces({ id, part: 'raw' }, isCovered ? 0 : reply.raw.head);
  const body = await readPart({ id }, reply.size, reply.covered !== undefined);
  try {
    const raw = await readPart({ id, part: 'raw' }, reply.raw.size, isCovered);
    const lines = redirects?.map(bytesToHex).join('\n');
    return {
      parts: { ...(body && { body }), ...(raw && { raw }), redirects: lines },
      around: { head, redirects },
    };
  } catch (error) {
    void closeFiles({ body });
    throw error;
  }
}

useReplies.subscribe(({ byNode }, { byNode: before }) => {
  if (byNode === before) return;
  for (const [node, { kept }] of Object.entries(before))
    if (kept?.values.body !== byNode[node]?.kept?.values.body) void closeFiles(kept?.values);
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
function secretsOf({ node: { id: request }, of }: Prepared): {
  secrets: Record<string, string>;
  cookies: string[];
  /** The Requests that cookies are of, by the name they go under */
  from: ReadonlyMap<string, string>;
} {
  const ids = coversInto(request, undefined, of);
  const from = new Map<string, string>();
  for (const id of ids) {
    const node = of.sheet.nodes.find(n => n.id === replyOwner(id));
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

/** The question that the user is asked now: one at a time, and the next one may be settled by then */
let asking: Promise<unknown> | null = null;

async function askAlone<T>(question: () => Promise<T>): Promise<T> {
  const answer = question();
  asking = answer;
  try {
    return await answer;
  } finally {
    asking = null;
  }
}

/** It isn't to be sent any more */
export class Stopped extends Error {
  constructor(readonly why: NotSent | null) {
    super('not to be sent any more');
  }
}

/** What came of it; `why` is null when all is as it was before */
export type Sent =
  | { is: 'answered'; status: number }
  | { is: 'failed' | 'cancelled' | 'declined' }
  | { is: 'stopped'; why: NotSent | null };

/**
 * `from`: the window of the button, where its question is asked. `check` throws a `Stopped` once it
 * isn't to be sent any more; it's asked until it goes out
 */
export async function send(
  node: string,
  from: Window,
  check: () => void = () => undefined
): Promise<Sent> {
  const id = crypto.randomUUID();
  const control = new AbortController();
  const since = performance.now();
  const sending = {
    id,
    state: 'values',
    done: 0,
    since,
    cancel: () => control.abort(),
  } as const;
  const isOurs = () => factsOf(node).sending?.id === id;
  // What the document has of the reply before can be read from elsewhere by now
  const settle = (change: RequestFacts = {}) => {
    const { sending: _sending, ...now } = factsOf(node);
    void _sending;
    if (isOurs()) setFacts(node, { ...now, ...change });
  };
  setFacts(node, { ...factsOf(node), sending, notSent: undefined });
  let hasReply = false;
  try {
    const prepared = await prepare(node, control.signal, check);
    const { node: typed, request, wires, of } = prepared;
    const key = requestKey(typed, of.sheet);
    const { secrets, cookies: given, from: cookiesFrom } = secretsOf(prepared);
    const call: Omit<SendRequest, 'op'> = {
      id,
      ...openDocument(),
      request,
      secrets,
      ...(given.length && { cookies: given }),
      files: linkedFiles(requestGoal(of.sheet, typed).sources),
    };
    await tellOwn();
    if (wires.isServerHidden)
      await requests({ op: 'forget', target: 'fromValues', ...openDocument() });
    check();
    settle({ sending: { ...sending, state: 'connecting' } });
    const onProgress = ({ state, done, total }: RequestProgress) =>
      settle({ sending: { ...sending, state, done, total } });
    let answer: SendRequest['answer'];
    for (;;) {
      const result = await sendRequest(
        { ...call, ...(answer && { answer }) },
        { onProgress, signal: control.signal }
      );
      answer = undefined;
      if (!result || !isOurs()) {
        settle();
        return { is: 'cancelled' };
      }
      if ('error' in result) {
        settle({ error: result.error });
        return { is: result.error.code === 'cancelled' ? 'cancelled' : 'failed' };
      }
      if ('reply' in result) {
        const { reply } = result;
        hasReply = true;
        const { parts, around } = await readParts(id, reply);
        if (!isOurs()) {
          await closeFiles(parts);
          return { is: 'cancelled' };
        }
        const host = firstHost(reply);
        const came = wires.cookies.map(one => (one.host ? one : { ...one, host }));
        const cookies = cookiesAfter(came, reply.cookies);
        const values = valuesOf(reply, parts, cookies);
        const toStore = replyToStore(reply, around, { key, hadCookies: cookies.length > 0 });
        const kept: KeptReply = { reply, values, cookies, key, ...(toStore && { toStore }) };
        settle({ kept, saved: undefined, error: undefined });
        return { is: 'answered', status: reply.status };
      }
      settle({ sending: { ...sending, state: 'asking' } });
      if (asking) {
        await asking.catch(() => undefined);
        continue;
      }
      const { ask } = result;
      const allow = await askAlone(() => askToSend(ask, cookiesFrom, from.closed ? window : from));
      // Not sent: all is as it was before the press
      if (!allow) {
        settle();
        return { is: 'declined' };
      }
      answer = { question: ask.id, allow };
    }
  } catch (error) {
    if (control.signal.aborted) {
      settle({ error: { code: 'cancelled', wasSent: hasReply } });
      return { is: 'cancelled' };
    }
    if (error instanceof Stopped || error instanceof Missing) {
      const why = error instanceof Missing ? { why: 'lack' as const, lack: error.lack } : error.why;
      settle(why ? { notSent: why } : {});
      return { is: 'stopped', why };
    }
    console.warn(error);
    settle({ error: { code: 'failed', wasSent: hasReply } });
    return { is: 'failed' };
  } finally {
    void requests({ op: 'drop', id });
  }
}

/** A reply on its way into a document, and back out of one as the engine gets it */
import type { HttpReply, ReplyHeader, ReplyStep } from '../../format/bitsmixer/request';
import {
  restSizeOf,
  REPLY_REST_MAX,
  STORED_REPLY_MAX,
  STORED_REPLY_VERSION,
  type StoredRedirect,
  type StoredReply,
} from '../../format/bitsmixer/stored-reply';
import { base64ToBytes } from '../../utils/base64';
import { bytesToHex } from '../../utils/hex';
import type { BmClient } from './client/client';
import { BmError } from './client/errors';
import { readWhole } from './client/read-whole';
import type { BmInputValue, BmPatchPiece } from './client/types';
import type { ReplyValues } from './projection/request-graph';
import { FILE_OUT } from './projection/sheet';
import { COVERED_VALUE, headerRecord, replyRecord } from './reply-record';

const NONE = new Uint8Array();
const utf8 = new TextEncoder();

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  parts.reduce((at, part) => (all.set(part, at), at + part.length), 0);
  return all;
}

const withoutCovered = (headers: readonly ReplyHeader[]): ReplyHeader[] =>
  headers.map(({ name, value, isLatin1, isCovered }) =>
    isCovered
      ? { name, value: COVERED_VALUE, isCovered }
      : { name, value, ...(isLatin1 && { isLatin1 }) }
  );

type Told = Pick<ReplyStep, 'http' | 'status' | 'size' | 'sentAt' | 'tookMs' | 'times'>;
const toldOf = ({ http, status, size, sentAt, tookMs, times }: Told): Told => ({
  http,
  status,
  size,
  sentAt,
  tookMs,
  times,
});

/** Field by field: what a later host tells besides is in no document before it is meant to be */
const stepOf = (step: ReplyStep) => {
  const { reason, headers, trailers, address, ip, isProxied, certificates, request } = step;
  return {
    ...toldOf(step),
    reason,
    headers: withoutCovered(headers),
    ...(trailers && { trailers: withoutCovered(trailers) }),
    address,
    ...(ip && { ip }),
    ...(isProxied && { isProxied }),
    ...(certificates && { certificates }),
    request,
  };
};

const setsCookies = ({ raw, headers, trailers = [] }: ReplyStep): boolean =>
  !!raw.covered?.length || [...headers, ...trailers].some(({ isCovered }) => isCovered);

export interface ReplyToStore {
  record: StoredReply;
  /** What follows the body in the entry */
  rest: Uint8Array;
}

/**
 * What a document keeps of a reply; null for nothing: a secret came back in it, or it says too much
 * besides its body. `head`: what came before the body. `redirects`: each as it came, when they
 * were read
 */
export function replyToStore(
  reply: HttpReply,
  { head, redirects }: { head: Uint8Array; redirects?: readonly Uint8Array[] },
  { key, hadCookies }: { key: string; hadCookies: boolean }
): ReplyToStore | null {
  if (reply.covered !== undefined) return null;
  const around = reply.raw.aroundChunks ? base64ToBytes(reply.raw.aroundChunks) : null;
  const isJoined = !around && reply.raw.size > head.length + reply.size;
  const own = setsCookies(reply) ? [] : [head, around ?? NONE];
  const ofRedirects = (reply.redirects ?? []).map((step, at) =>
    step.covered === undefined && !setsCookies(step) ? redirects?.[at] : undefined
  );
  const made = (hasRaw: boolean, hasRedirects: boolean): ReplyToStore => ({
    record: {
      version: STORED_REPLY_VERSION,
      requestKey: key,
      ...stepOf(reply),
      ...(hasRaw &&
        own.length && {
          raw: {
            head: head.length,
            ...(around && { aroundChunks: around.length }),
            ...(isJoined && { isJoined }),
          },
        }),
      ...(reply.redirects && {
        redirects: reply.redirects.map((step, at): StoredRedirect => {
          if (step.covered !== undefined) return { ...toldOf(step), isCovered: true };
          const size = hasRedirects ? ofRedirects[at]?.length : undefined;
          return { ...stepOf(step), ...(size !== undefined && { raw: { size } }) };
        }),
      }),
      ...(reply.stoppedAt && { stoppedAt: reply.stoppedAt }),
      ...(hadCookies && { hadCookies }),
    },
    rest: joined([
      ...(hasRaw ? own : []),
      ...(hasRedirects ? ofRedirects.flatMap(bytes => bytes ?? []) : []),
    ]),
  });
  const whole = made(true, true);
  const { record, rest } = whole.rest.length <= REPLY_REST_MAX ? whole : made(true, false);
  const isSmall = utf8.encode(JSON.stringify(record)).length <= STORED_REPLY_MAX;
  return isSmall && rest.length <= REPLY_REST_MAX ? { record, rest } : null;
}

/** What isn't known any more of a covered step */
const NOT_KEPT = {
  reason: '',
  headers: [],
  raw: { size: 0, head: 0 },
  address: '',
  request: { version: 1, method: '', address: '', headers: [] },
} satisfies Partial<ReplyStep>;

/** As the host would have told it; a step that isn't kept is a covered one */
export function replyOfStored(stored: StoredReply): HttpReply {
  const { requestKey: _key, hadCookies: _had, raw, redirects, ...step } = stored;
  void [_key, _had];
  const around = raw?.aroundChunks ?? 0;
  return {
    ...step,
    raw: {
      size: raw ? raw.head + step.size + around : 0,
      head: raw?.head ?? 0,
      ...(raw?.isJoined && { isJoined: true }),
    },
    ...(redirects && {
      redirects: redirects.map((one): ReplyStep => {
        if (one.isCovered) return { ...NOT_KEPT, ...toldOf(one), covered: [] };
        return { ...one, raw: { size: one.raw?.size ?? 0, head: 0 } };
      }),
    }),
  };
}

/**
 * The patch that makes the reply as it came of its entry: each line around the chunks in its place,
 * and the rest gone. Null when the chunks aren't those of this body
 */
function rawPatch(
  size: number,
  rest: Uint8Array,
  head: number,
  end: number
): BmPatchPiece[] | null {
  const pieces: { at: number; from: number; to: number }[] = [{ at: 0, from: 0, to: head }];
  let at = 0;
  for (let from = head; from < end; ) {
    const line = rest.indexOf(0x0a, from) + 1;
    if (!line || line > end) return null;
    const chunk = parseInt(new TextDecoder().decode(rest.subarray(from, line)), 16);
    if (Number.isNaN(chunk) || chunk < 0 || at + chunk > size) return null;
    const last = pieces[pieces.length - 1];
    // The end of the one before, and this one's size
    last.to = line;
    if (chunk === 0) {
      last.to = end;
      break;
    }
    at += chunk;
    const lineEnd = rest.indexOf(0x0a, line) + 1;
    if (!lineEnd || lineEnd > end) return null;
    pieces.push({ at, from: line, to: lineEnd });
    from = lineEnd;
  }
  if (end > head && at !== size) return null;
  const last = pieces[pieces.length - 1];
  const isAtEnd = last.at === size;
  const patch = pieces.map(
    (piece): BmPatchPiece => ({
      at: piece.at,
      delete: isAtEnd && piece === last ? rest.length : 0,
      hex: bytesToHex(rest.subarray(piece.from, piece.to)),
    })
  );
  if (!isAtEnd && rest.length) patch.push({ at: size, delete: rest.length, hex: '' });
  return patch.filter(piece => piece.delete || piece.hex);
}

/** The outputs of its Request that have something */
export const storedPorts = ({ raw, redirects, hadCookies }: StoredReply): ReadonlySet<string> =>
  new Set([
    ...[FILE_OUT, 'status', 'replyHeaders', 'reply'],
    ...(hadCookies ? [] : ['replyCookies']),
    ...(raw ? ['raw'] : []),
    ...(redirects?.every(one => !one.isCovered && one.raw) ? ['redirects'] : []),
  ]);

type OfEntry = Extract<BmInputValue, { entry: object } | { file: string }>;

/** What an entry has after the body, read on its own; null when it can't be */
export async function readRest(
  client: Pick<BmClient, 'readInputBytes'>,
  entry: OfEntry,
  stored: StoredReply
): Promise<Uint8Array | null> {
  try {
    return await readWhole(client, entry, restSizeOf(stored), undefined, stored.size);
  } catch (error) {
    if (error instanceof BmError) return null;
    throw error;
  }
}

/**
 * The parts of a reply that a document kept, as the engine gets them. `entry`: all of its source's
 * bytes, and `rest` those after the body. Null when the two don't fit
 */
export function storedValues(
  stored: StoredReply,
  entry: OfEntry,
  rest: Uint8Array
): ReplyValues | null {
  const { size, raw, redirects, hadCookies } = stored;
  const end = raw ? raw.head + (raw.aroundChunks ?? 0) : 0;
  const patched = (patch: BmPatchPiece[]): OfEntry => (patch.length ? { ...entry, patch } : entry);
  const rawPieces = raw && rawPatch(size, rest, raw.head, end);
  if (rawPieces === null) return null;
  const lines: string[] = [];
  let at = end;
  for (const one of redirects ?? []) {
    if (one.isCovered || !one.raw) continue;
    lines.push(bytesToHex(rest.subarray(at, at + one.raw.size)));
    at += one.raw.size;
  }
  const reply = replyOfStored(stored);
  return {
    body: patched(rest.length ? [{ at: size, delete: rest.length, hex: '' }] : []),
    ...(rawPieces && { raw: patched(rawPieces) }),
    ...(lines.length === (redirects?.length ?? 0) && { redirects: lines.join('\n') }),
    ...(!hadCookies && { cookies: { hex: '', valueType: 'text' } }),
    covered: [],
    status: stored.status,
    headers: JSON.stringify(headerRecord(stored.headers)),
    reply: JSON.stringify(replyRecord(reply)),
  };
}

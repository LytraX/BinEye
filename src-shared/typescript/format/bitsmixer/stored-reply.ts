/**
 * A reply that a document keeps (DOCUMENT.md, "A reply"): a `data` source that a Request names, with
 * this record in its field `reply`. The source's entry has the bytes, each once: the body, then what
 * was before it, then what was between its chunks, then each redirect as it came. So the body is the
 * entry's first `size` bytes, and the sizes of the others are in `raw`.
 *
 * It is a `data` source because a build that doesn't know a source's kind keeps none of its entries
 * for an undo: with a kind of its own, an older build would lose the bytes.
 */
import {
  array,
  enum as zEnum,
  int,
  literal,
  minimum,
  number,
  object,
  optional,
  refine,
  string,
  union,
  type infer as zInfer,
} from 'zod/mini';
import { isPlainObject } from '../../utils/object';
import { isEmbedded, isKnownSourceDoc, type EmbeddedDataDoc, type SourceDoc } from './schema';

/** Raised when a reader of the one before would misread it */
export const STORED_REPLY_VERSION = 1;

/**
 * The most that the record takes, as JSON: a manifest may have 16 MiB for all there is in a document.
 * One with more isn't kept
 */
export const STORED_REPLY_MAX = 1 << 20;

/** The most that an entry has after the body: read at opening, and what one patch may have */
export const REPLY_REST_MAX = 1 << 20;

const Size = int().check(minimum(0));
const Yes = optional(literal(true));

const SentPartSchema = union([
  object({ text: string() }),
  object({ bytes: string() }),
  object({ secrets: array(string()) }),
  object({ cookies: literal(true) }),
]);

const SentRequestSchema = object({
  version: literal(1),
  method: string(),
  address: string(),
  headers: array(object({ name: string(), value: array(SentPartSchema) })),
  body: optional(
    object({
      size: optional(Size),
      sha256: optional(string()),
      parts: optional(array(SentPartSchema)),
    })
  ),
});

/** The value of one that is covered isn't kept: `(covered)` is in its place */
const HeadersSchema = array(
  object({ name: string(), value: string(), isLatin1: Yes, isCovered: Yes })
);

const Milliseconds = number().check(minimum(0));
const TimesSchema = object({
  proxy: optional(Milliseconds),
  name: optional(Milliseconds),
  connect: Milliseconds,
  tls: optional(Milliseconds),
  send: Milliseconds,
  wait: Milliseconds,
  receive: Milliseconds,
});

/** What is said of each step of the way, also of one that isn't kept for what came back in it */
const told = {
  http: string(),
  status: int(),
  size: Size,
  // What a date can be
  sentAt: number().check(refine(at => Math.abs(at) <= 8.64e15, 'a time in milliseconds')),
  tookMs: Milliseconds,
  times: TimesSchema,
};

const WebAddress = string().check(
  refine(text => /^https?:\/\//i.test(text) && URL.canParse(text), 'an http or https address')
);

const step = {
  ...told,
  reason: string(),
  headers: HeadersSchema,
  trailers: optional(HeadersSchema),
  address: WebAddress,
  ip: optional(string()),
  isProxied: Yes,
  certificates: optional(array(string())),
  request: SentRequestSchema,
};

const RedirectSchema = object({
  ...step,
  isCovered: optional(literal(false)),
  /** As it came, its body too. Absent with a cookie in it, or when they were too large */
  raw: optional(object({ size: Size })),
});
/** A secret came back in it */
const CoveredRedirectSchema = object({ ...told, isCovered: literal(true) });

const StoredReplySchema = object({
  ...step,
  version: literal(STORED_REPLY_VERSION),
  /** Of what was sent: another one of the node's means that it changed since */
  requestKey: string(),
  /**
   * What the entry has beside the body to make the reply as it came: the bytes before it, and those
   * around the data of its chunks. Absent with a cookie in it, or when it was too large
   */
  raw: optional(
    object({ head: Size, aroundChunks: optional(Size), isJoined: Yes })
  ),
  redirects: optional(array(union([CoveredRedirectSchema, RedirectSchema]))),
  stoppedAt: optional(zEnum(['notAllowed', 'plain', 'tooMany', 'badAddress'])),
  /** The output Cookies had some, which aren't kept */
  hadCookies: Yes,
});

export type StoredReply = zInfer<typeof StoredReplySchema>;
export type StoredRedirect = NonNullable<StoredReply['redirects']>[number];

/** `newer`: a later BinEye wrote it. `damaged`: its record isn't one, or doesn't fit its bytes */
export type UnreadReply = 'missing' | 'newer' | 'damaged';
export type ReadReply = { ref: EmbeddedDataDoc; reply: StoredReply } | { unread: UnreadReply };

/** How much an entry has after the body */
export const restSizeOf = ({ raw, redirects = [] }: StoredReply): number =>
  (raw ? raw.head + (raw.aroundChunks ?? 0) : 0) +
  redirects.reduce((sum, one) => sum + (!one.isCovered && one.raw ? one.raw.size : 0), 0);

/**
 * What a Request's source says of its reply. Null for a source that isn't one, as an Input's: then
 * the Request has none
 */
export function readStoredReply(ref: SourceDoc | undefined): ReadReply | null {
  if (!ref) return { unread: 'missing' };
  if (!('reply' in ref) || ref.reply === undefined) return null;
  if (!isKnownSourceDoc(ref)) return { unread: 'newer' };
  if (ref.kind !== 'data' || !isEmbedded(ref)) return { unread: 'damaged' };
  const version = isPlainObject(ref.reply) ? ref.reply.version : undefined;
  if (typeof version === 'number' && version > STORED_REPLY_VERSION) return { unread: 'newer' };
  const { success, data: reply } = StoredReplySchema.safeParse(ref.reply);
  const isWhole =
    success &&
    !ref.patch?.length &&
    restSizeOf(reply) <= REPLY_REST_MAX &&
    reply.size + restSizeOf(reply) === ref.size;
  return isWhole ? { ref, reply } : { unread: 'damaged' };
}

/**
 * Sending HTTP requests, as the page asks its host for it (docs/en/architecture/bitsmixer/HOST.md,
 * "Requests"). A finished request goes in and a reply comes out: who made it, a node or a step of
 * another tool, makes no difference.
 *
 * - **The page names the values, and the host reads them** from the engine as the last thing before
 *   it sends (`{ node, port }`). The engine also tells the host what each is made with, so a secret
 *   can't get past it under another name.
 * - **What the user put in themselves never asks; what came with a file or from an agent asks once.**
 *   The page tells the host what is the user's own (`allow`), and the host keeps it. `send` is
 *   answered with a question (`ask`) when something in it is neither that nor was answered before.
 *   The page shows it, and sends the same again with the answer. An answer is good for one question,
 *   and for nothing that wasn't in it.
 * - Nothing is ever sent twice by itself.
 */
import type { HttpReply } from '../../format/bitsmixer/request';

export const REQUEST_VERSION = 1;

/** A stretch of an address, a header's value or a body: a list of them is one after the other */
export type RequestPiece =
  | { text: string }
  /** In Base64 */
  | { bytes: string }
  /**
   * What the engine has at a node's output: bytes, or text as UTF-8. A Secret is one too. Never a
   * list's, which the page knows by its type and the host doesn't
   */
  | { node: string; port: string }
  /** These, written so. `percent`: a space is %20; `form`: a space is + */
  | { as: 'base64' | 'percent' | 'form' | 'json' | 'xml'; of: RequestPiece[] };

export interface RequestHeader {
  /** A space, a colon or a line break in it is refused, and a line break in its value */
  name: string;
  value: RequestPiece[];
}

export interface RequestOptions {
  /** Off: a redirect is the reply */
  isFollowing?: boolean;
  /** For all of it, 1,000 to 3,600,000; absent: 60,000 */
  timeoutMs?: number;
  /** The largest body of a reply, in bytes, at most `REPLY_MOST`; absent: `REPLY_LIMIT` */
  replyLimit?: number;
}

export const REQUEST_TIMEOUT = { min: 1000, usual: 60_000, max: 3_600_000 } as const;
export const REPLY_LIMIT = 16 << 20;
export const REPLY_MOST = 256 << 20;

export interface HttpRequest {
  version: typeof REQUEST_VERSION;
  /** As it's written: letters, mostly capitals. Not `CONNECT`, and no `HEAD` with a body */
  method: string;
  /**
   * Whole, `http:` or `https:`, in ASCII: what needs it percent-encoded, and a host in another
   * alphabet in its `xn--` form, as `new URL()` gives it. No user and password in it. What is after
   * a # isn't sent
   */
  address: RequestPiece[];
  /**
   * In their order. The host adds `Host`, `User-Agent` and `Content-Length` where they aren't
   * there; `User-Agent` with an empty value leaves it out. `Content-Length`, `Transfer-Encoding`
   * and `Connection` can't be given
   */
  headers: RequestHeader[];
  /** Absent: none. An empty one is sent as one of no bytes */
  body?: RequestPiece[];
  options?: RequestOptions;
}

/** A document, by its id and its file as the host knows it; "" while it has none */
export interface OfDocument {
  doc: string;
  docPath: string;
}

/** Where in a request something goes */
export type RequestPlace =
  | { in: 'address' }
  | { in: 'header'; name: string }
  /**
   * `for`: in the list of `approvals` alone, as a secret in a body is allowed for one method and
   * path. That is as it's written, `{{}}` for a value in it, and without what is after a ?
   */
  | { in: 'body'; for?: { method: string; path: string } };

export interface SecretUse {
  /** Its name */
  secret: string;
  place: RequestPlace;
}

/** An address that isn't out on the internet: in the user's network, or on this computer */
export type NearPlace = 'network' | 'computer';

/** Where a request goes: what an answer of the user's holds for */
export interface RequestTarget {
  scheme: 'http' | 'https';
  /** Small letters, in its `xn--` form; an IPv6 address without its brackets */
  host: string;
  port: number;
}

/** What the host wants to know before it sends. Made from what it found, never from the page */
export interface RequestQuestion {
  id: string;
  target: RequestTarget;
  method: string;
  /** The whole address, as it will go out */
  address: string;
  /** The body's bytes; absent without one */
  size?: number;
  /** All the secrets in it and where they go, and the names of all the linked files */
  secrets: SecretUse[];
  files: string[];
  /** What of it nobody allowed yet. At least one */
  asks: {
    /** The document may not send there yet */
    isNewHost?: true;
    /**
     * Those of `secrets` that aren't allowed there, or not in that place; one in the body also when
     * it's allowed for another method or path
     */
    secrets?: SecretUse[];
    /** Those of `files` that aren't */
    files?: string[];
    /** It leads to such an address. For a name this is known only once the rest was answered */
    near?: { ip: string; place: NearPlace };
  };
}

export type RequestAnswer = 'once' | 'always';

/** What of a request the user put in: typed, pasted as text, picked from a list or wired */
export interface OwnRequest {
  method: string;
  /**
   * As in `HttpRequest`. Its server is allowed, also in the user's network and on this computer. One
   * whose server a value gives is left out (`fromValues`), and so is what isn't an address yet
   */
  address: RequestPiece[];
  /** Those whose place there is the user's own too; no others */
  secrets: SecretUse[];
  /** The linked files that the user put into it, by their ids */
  files: string[];
}

/** What a document may send without a question: the user's own, and what has an *Always allow* */
export interface RequestApproval {
  target: RequestTarget;
  secrets: SecretUse[];
  /** The linked files, by their paths */
  files: string[];
  near: NearPlace[];
}

/** What of a certificate isn't right */
export type CertificateFault =
  | 'expired'
  | 'notYetValid'
  /** It's another name's */
  | 'otherName'
  /** Nobody this computer trusts has signed it, or only it itself */
  | 'untrusted'
  | 'revoked'
  | 'other';

export type RequestErrorCode =
  // Refused before anything was sent
  | 'badRequest'
  /** The host doesn't know the document */
  | 'notApproved'
  /** The question wasn't the host's, was used before, or asked for less than what is sent now */
  | 'badAnswer'
  /** With the `place` */
  | 'badMethod'
  | 'badAddress'
  /** Not `http:` or `https:` */
  | 'badScheme'
  /** A name that isn't one, or a line break. With the `place` */
  | 'badHeader'
  /** `Content-Length` and its like, which BinEye writes itself. With the `place` */
  | 'ownHeader'
  /** A node's value isn't there, failed, or is no bytes and no text. With the `node` and the `place` */
  | 'noValue'
  | 'tooLargeToSend'
  /** With the `secrets` */
  | 'secretInAddress'
  | 'secretOverHttp'
  // On the way
  | 'offline'
  | 'unknownHost'
  | 'noConnection'
  /** With `ms`, and whether it was `connecting` */
  | 'timeout'
  /** The two have no version of TLS in common, or it isn't TLS at all */
  | 'tls'
  /** With the `fault`, and the day for a certificate that ran out */
  | 'certificate'
  /** This computer has no list of whom to trust (Linux) */
  | 'noTrustList'
  | 'proxy'
  /** The proxy wants a sign-in */
  | 'proxySignIn'
  | 'brokenOff'
  /** What came isn't HTTP as it must be */
  | 'badReply'
  /** With the `limit` */
  | 'replyTooLarge'
  | 'cancelled'
  /** Something here, with no word for it */
  | 'failed';

export interface RequestError {
  code: RequestErrorCode;
  /** False: for certain nothing went out. True: the server may have it */
  wasSent: boolean;
  place?: RequestPlace;
  node?: string;
  /**
   * The server it came to, as `https://host` or `https://host:port`, when a redirect had led there:
   * then it isn't the one of the request's address
   */
  server?: string;
  secrets?: string[];
  fault?: CertificateFault;
  /** The day a certificate ran out, or begins, in milliseconds since 1970, where the system says */
  faultAt?: number;
  ms?: number;
  isConnecting?: boolean;
  limit?: number;
}

export type SendResult =
  | { reply: HttpReply }
  /** Nothing was sent: the page asks, and sends again with the answer */
  | { ask: RequestQuestion }
  | { error: RequestError };

export interface RequestProgress {
  /** The one `send` was given */
  id: string;
  /** `sending` and `receiving` are of the body */
  state: 'connecting' | 'sending' | 'waiting' | 'receiving';
  done: number;
  /** Absent when nobody knows it */
  total?: number;
}

export interface SendRequest extends OfDocument {
  op: 'send';
  /** The page's own, new for each: `cancel` and the progress name it, and so does the body */
  id: string;
  request: HttpRequest;
  /**
   * The names of the secrets, by their nodes. One that the engine finds in a value and that isn't
   * here is refused (`badRequest`)
   */
  secrets: Record<string, string>;
  /**
   * Those nodes in `secrets` whose value is the cookies of a reply, as the `Cookie` header has them.
   * Each cookie's value is sought in the reply by itself, from 16 bytes on, and never the whole
   * text: `theme=dark` covers nothing
   */
  cookies?: string[];
  /** The linked files that it's made with, by the ids the host gave them as it opened them */
  files: string[];
  answer?: { question: string; allow: RequestAnswer };
}

/**
 * All of a reply as it came (`HttpReply.raw`), or of the redirect before it that is at this place in
 * `redirects`, from 0 on. Without one it's the reply's body
 */
export type ReplyPart = 'raw' | { redirect: number };

export type RequestCall =
  | SendRequest
  /** Answered at once; the `send` ends with `cancelled` */
  | { op: 'cancel'; id: string }
  /**
   * A piece of a reply's body, or of one as it came, at most `BODY_PIECE` bytes. The host keeps them
   * all until `drop`
   */
  | { op: 'body'; id: string; part?: ReplyPart; offset: number; length: number }
  /**
   * The whole body, or one as it came, as a file for the engine, as a dropped one is. Refused
   * (`isCovered`) for a reply or a redirect that is covered, and as it came also for one with
   * cookies (`RawReply.covered`): this one is on the disk as it is
   */
  | { op: 'file'; id: string; part?: ReplyPart }
  | { op: 'drop'; id: string }
  | ({ op: 'approvals' } & OfDocument)
  /**
   * What the user put in themselves, at the latest before the `send`. It's kept in the list of
   * `approvals`, over restarts too, and goes along with a Save As
   */
  | ({
      op: 'allow';
      own: OwnRequest[];
      /**
       * The user let a value say which server it is, by a wire or a `{{name}}` of theirs: each on
       * the internet is allowed from then on, for what goes along without a secret and without a
       * linked file
       */
      fromValues?: true;
    } & OfDocument)
  /**
   * All that was allowed for the target, or `fromValues`. The page then no longer calls it the
   * user's own either, until they put it in again
   */
  | ({ op: 'forget'; target: RequestTarget | 'fromValues' } & OfDocument);

export const BODY_PIECE = 3 << 20;

/** Why a call other than `send` has no answer */
export interface RequestRefusal {
  refused: 'badRequest' | 'notApproved' | 'notThere' | 'isCovered' | 'failed';
}

interface Replies {
  send: SendResult;
  body: { base64: string };
  file: { file: string; size: number };
  approvals: { approvals: RequestApproval[]; fromValues?: true };
}

export type RequestReply<Op extends RequestCall['op']> = Op extends keyof Replies
  ? Replies[Op]
  : { ok: true };

/** What a host that sends puts on window, beside BmHostWindow. It never rejects */
export interface RequestsHost {
  bmRequests(call: RequestCall): Promise<RequestReply<RequestCall['op']> | RequestRefusal>;
  /** Called by the host while a request is under way, at most ten times a second */
  onBmRequestProgress?: (progress: RequestProgress) => void;
}

/** Whether the page runs in a host that sends */
export function hasRequests(win: unknown = globalThis): win is RequestsHost {
  return typeof (win as Partial<RequestsHost>).bmRequests === 'function';
}

export function isRequestRefused(reply: object): reply is RequestRefusal {
  return 'refused' in reply;
}

/** Asks the host; undefined where there is none that sends */
export async function requests<C extends RequestCall>(
  call: C,
  win: unknown = globalThis
): Promise<RequestReply<C['op']> | RequestRefusal | undefined> {
  if (!hasRequests(win)) return undefined;
  const reply = await win.bmRequests(call);
  return reply as RequestReply<C['op']> | RequestRefusal;
}

const listeners = new Map<string, (progress: RequestProgress) => void>();

/** What a sender gives beside the request */
export interface Sending {
  onProgress?: (progress: RequestProgress) => void;
  signal?: AbortSignal;
}

/** Sends one, tells how far it is and cancels it with the signal; undefined where no host sends */
export async function sendRequest(
  sent: Omit<SendRequest, 'op'>,
  { onProgress, signal }: Sending = {},
  win: unknown = globalThis
): Promise<SendResult | undefined> {
  if (!hasRequests(win)) return undefined;
  win.onBmRequestProgress = progress => listeners.get(progress.id)?.(progress);
  if (onProgress) listeners.set(sent.id, onProgress);
  const cancel = () => void win.bmRequests({ op: 'cancel', id: sent.id });
  signal?.addEventListener('abort', cancel);
  try {
    if (signal?.aborted) return { error: { code: 'cancelled', wasSent: false } };
    const reply = await requests({ op: 'send', ...sent }, win);
    if (!reply || isRequestRefused(reply)) return { error: { code: 'badRequest', wasSent: false } };
    return reply;
  } finally {
    listeners.delete(sent.id);
    signal?.removeEventListener('abort', cancel);
  }
}

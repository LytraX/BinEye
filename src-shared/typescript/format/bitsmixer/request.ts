/**
 * An HTTP request as it was sent, and its reply: what a document keeps of the two. Nothing here is
 * a node's: a step of another tool sends the same and gets the same
 * (docs/en/architecture/bitsmixer/HOST.md, "Requests").
 *
 * No value of a secret is ever in a `SentRequest`: its name is there in its place. A reply may have
 * one in it, and says so (`covered`): then none of it may be saved.
 */

/** Raised when a reader of the one before would misread it */
export const SENT_REQUEST_VERSION = 1;
export const HTTP_REPLY_VERSION = 1;

/** A stretch of what was sent */
export type SentPart =
  | { text: string }
  /** Base64, of bytes that aren't UTF-8 */
  | { bytes: string }
  /** Here was a value made with these secrets, or one of them itself */
  | { secrets: string[] }
  /** Here were cookies that redirects on the way set */
  | { cookies: true };

export interface SentHeader {
  name: string;
  value: SentPart[];
}

export interface SentBody {
  /** Absent when it was made with a secret: a length tells something of it */
  size?: number;
  /** Of all of it, in hex. Absent when it was made with a secret, which could be guessed from it */
  sha256?: string;
  /** Absent over `SENT_BODY_MAX` */
  parts?: SentPart[];
}

/** A longer body is known by its size and its hash alone */
export const SENT_BODY_MAX = 64 << 10;

export interface SentRequest {
  version: typeof SENT_REQUEST_VERSION;
  method: string;
  /** Whole, as it went out. No secret can be in one: the host refuses it */
  address: string;
  /**
   * All of them in their order, also those that BinEye added. `Content-Length` has the secrets'
   * names when one is in the body: it tells something of it
   */
  headers: SentHeader[];
  body?: SentBody;
}

export interface ReplyHeader {
  /** With its capitals, as it came */
  name: string;
  /** As text: read as UTF-8, or byte for byte as Latin-1 when it isn't that */
  value: string;
  /** Read as Latin-1 */
  isLatin1?: true;
  /** It signs somebody in (`Set-Cookie`): shown only when asked for, and never saved */
  isCovered?: true;
}

/**
 * Why the last redirect wasn't followed though the request said so. `notAllowed`: it leads into the
 * user's network or to this computer, which nobody allowed; it would take a body to another server;
 * or a secret is in its address. `plain`: from HTTPS to HTTP. `tooMany`: five were followed. Another
 * server gets only `Accept`, `Accept-Language`, `Accept-Encoding`, `User-Agent`, `Range`, and those
 * cookies of the way that are for it
 */
export type RedirectStop = 'notAllowed' | 'plain' | 'tooMany' | 'badAddress';

/**
 * Where the time of a reply went, in milliseconds, with thousandths: of its own request alone, not
 * of the redirects before it. They follow one another, and one that didn't happen is absent
 */
export interface ReplyTimes {
  /** Asking the system for its proxy, which can run a script of the network's */
  proxy?: number;
  /** Looking up the name, the proxy's when there is one. None for an address in numbers */
  name?: number;
  /** To the server; by a proxy also from there on, but with SOCKS and HTTPS that is in `tls` */
  connect: number;
  /** Agreeing on the encryption. Over HTTPS only */
  tls?: number;
  send: number;
  /** For the first byte, also of a 1xx before the reply */
  wait: number;
  /** From the first byte to the last */
  receive: number;
}

/**
 * The bytes of a reply as they came: the status line, the headers with their capitals, spaces and
 * line ends, the empty line, the body, which is in its chunks with the trailers when it came so. No
 * 1xx, and not what a proxy said to a `CONNECT`. A header folded over more
 * lines is on one, the only thing in it that isn't as it came
 */
export interface RawReply {
  size: number;
  /** How much of it is before the body, with the empty line */
  head: number;
  /**
   * Of a body in chunks, in Base64: all that isn't data, in its order, so the lines with the sizes,
   * the line ends after the data, and the trailers. None with a covered header, nor over 256 KiB
   */
  aroundChunks?: string;
  /**
   * The stretches of it that are never saved, `[from, size]` in their order: the values of the
   * covered headers. Their names and line ends aren't in them
   */
  covered?: [from: number, size: number][];
  /**
   * The body came in so many small chunks that it's here as one: without their sizes and without
   * the trailers
   */
  isJoined?: true;
}

/** A cookie that a server set, for who sends the next request. It signs somebody in: never saved */
export interface ReplyCookie {
  /** A `Set-Cookie` as it came: `sid=abc; Path=/; HttpOnly`. As text, as a header's value is */
  value: string;
  /** Read as Latin-1 */
  isLatin1?: true;
  /** The address whose reply had it */
  address: string;
}

/** One request of a send as it went out, and the whole reply it got */
export interface ReplyStep {
  /** "1.0" or "1.1" */
  http: string;
  status: number;
  /** The words after the status, often none */
  reason: string;
  /** In their order, a name that came twice twice */
  headers: ReplyHeader[];
  /** After the body, in a chunked reply */
  trailers?: ReplyHeader[];
  /** The body's bytes, as they came: also packed, when the request asked for that */
  size: number;
  raw: RawReply;
  /** When it was sent, in milliseconds since 1970 */
  sentAt: number;
  /** From then to the last byte, in whole milliseconds */
  tookMs: number;
  times: ReplyTimes;
  /** The one that answered */
  address: string;
  /** The IP address it had; a proxy's when `isProxied` */
  ip?: string;
  isProxied?: true;
  /** The server's certificate first, then those above it: DER in Base64. None over HTTP */
  certificates?: string[];
  request: SentRequest;
  /**
   * The names of the secrets that were sent and came back, as they are or in hex, Base64 or
   * percent-encoded. All of it is covered then, its address and its request too, and lives no longer
   * than the session. Not sought in `Set-Cookie`, which is covered by itself. Empty when it's
   * only a cookie that no wire brought: that the reply or a redirect on the way set
   */
  covered?: string[];
}

/**
 * A reply that came whole, after the redirects. One that broke off is an error and leaves nothing.
 * `sentAt` and `tookMs` are of the whole way here, and `times` of the last request alone. `covered`
 * says nothing of the redirects: each has its own
 */
export interface HttpReply extends ReplyStep {
  version: typeof HTTP_REPLY_VERSION;
  /** Those that were followed, in their order, each with its own times. At most five */
  redirects?: ReplyStep[];
  /** Of all that came on the way and of the reply itself, the oldest first */
  cookies?: ReplyCookie[];
  stoppedAt?: RedirectStop;
}

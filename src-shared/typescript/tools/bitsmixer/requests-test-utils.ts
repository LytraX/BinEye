/**
 * A stand-in for the host that sends requests: the same questions, refusals and answers, and
 * replies that a test makes up. Nothing leaves the page
 */
import { bytesToBase64 } from '../../utils/base64';
import {
  HTTP_REPLY_VERSION,
  SENT_REQUEST_VERSION,
  type HttpReply,
  type RawReply,
  type ReplyCookie,
  type ReplyStep,
  type RedirectStop,
  type ReplyTimes,
  type SentHeader,
  type SentPart,
  type SentRequest,
} from '../../format/bitsmixer/request';
import {
  REPLY_LIMIT,
  type HttpRequest,
  type OfDocument,
  type ReplyPart,
  type RequestApproval,
  type RequestCall,
  type RequestError,
  type RequestPiece,
  type RequestPlace,
  type RequestProgress,
  type RequestQuestion,
  type RequestRefusal,
  type RequestsHost,
  type RequestTarget,
  type SecretUse,
  type SendRequest,
  type SendResult,
} from './requests';

/** What the engine would say of a node's output */
export interface FakeValue {
  value: string | Uint8Array;
  /** The secrets' nodes it's made with; a Secret names itself */
  madeWith?: string[];
}

/** What the made-up server does with a request */
export interface FakeReply {
  status?: number;
  reason?: string;
  /** A list: the header as often */
  headers?: Record<string, string | string[]>;
  /** Those that redirects set on the way to it; its own are in `headers` */
  cookies?: ReplyCookie[];
  body?: string | Uint8Array;
  /** What it waits for before it answers: a slow server, or one that never does */
  until?: Promise<unknown>;
  /** In the place of an answer */
  error?: Omit<RequestError, 'wasSent'> & { wasSent?: boolean };
  /** The secrets that came back in it */
  covered?: string[];
  times?: Partial<ReplyTimes>;
  /**
   * Those that were followed before it. The first one's address is the request's, and each next one's
   * is the `Location` of the one before it
   */
  redirects?: FakeRedirect[];
  stoppedAt?: RedirectStop;
}

/** Without a status it's a 302 */
export type FakeRedirect = Pick<
  FakeReply,
  'status' | 'reason' | 'headers' | 'body' | 'covered' | 'times'
>;

export interface FakeRequests extends RequestsHost {
  /** All that went out, without what redirects made of it: a request sent twice is here twice */
  sent: SentRequest[];
  questions: RequestQuestion[];
  /** By "<doc> <docPath>" */
  approvals: Map<string, RequestApproval[]>;
  /** The documents whose values may say which server it is, as `approvals` names them */
  fromValues: Set<string>;
}

const utf8 = new TextEncoder();

const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), char => char.charCodeAt(0));

const isCookie = (name: string): boolean => /^set-cookie2?$/i.test(name);

const isSameTarget = (a: RequestTarget, b: RequestTarget): boolean =>
  a.scheme === b.scheme && a.host === b.host && a.port === b.port;

function textOfPlace(place: RequestPlace): string {
  if (place.in === 'header') return `header ${place.name.toLowerCase()}`;
  return place.in === 'body' && place.for ? `body ${place.for.method} ${place.for.path}` : place.in;
}

/** As an approval has it: one in the body with the method and the path */
const usesFor = (secrets: readonly SecretUse[], method: string, path: string): SecretUse[] =>
  secrets.map(use =>
    use.place.in === 'body' ? { ...use, place: { in: 'body', for: { method, path } } } : use
  );

const isSameUse = (a: SecretUse, b: SecretUse): boolean =>
  a.secret === b.secret && textOfPlace(a.place) === textOfPlace(b.place);

function targetOf(address: string): RequestTarget | undefined {
  const url = URL.parse(address);
  const scheme = url?.protocol.slice(0, -1);
  if (!url || (scheme !== 'http' && scheme !== 'https')) return undefined;
  return { scheme, host: url.hostname, port: Number(url.port) || (scheme === 'http' ? 80 : 443) };
}

/** The server an address names before any value in it, and its path as it's written */
function writtenOf(address: readonly RequestPiece[]): { target?: RequestTarget; path: string } {
  const texts = address.map(piece => ('text' in piece ? piece.text : null));
  const end = texts.indexOf(null);
  const before = (end < 0 ? texts : texts.slice(0, end)).join('');
  // One more letter makes it another server as long as its name isn't over
  const [one, two] = ['x', 'xx'].map(more => targetOf(before + (end < 0 ? '' : more)));
  const [whole] = texts
    .map(text => text ?? '{{}}')
    .join('')
    .split(/[?#]/, 1);
  const path = /^[a-z][a-z0-9+.-]*:\/\/[^/]*(.*)$/i.exec(whole)?.[1] ?? whole;
  return {
    ...(one && two && isSameTarget(one, two) && { target: one }),
    path: path || '/',
  };
}

/** As the real one asks, for the addresses a test uses */
function nearOf(host: string): RequestQuestion['asks']['near'] {
  if (host === 'localhost') return { ip: '127.0.0.1', place: 'computer' };
  if (host.startsWith('127.')) return { ip: host, place: 'computer' };
  return /^(10|192\.168)\./.test(host) ? { ip: host, place: 'network' } : undefined;
}

/** A reply's bytes as they'd have come, and where its cookies are in them */
function rawOf(
  first: string,
  headers: [name: string, value: string][],
  body: Uint8Array
): { bytes: Uint8Array; raw: RawReply } {
  let head = `${first}\r\n`;
  const covered: [number, number][] = [];
  for (const [name, value] of headers) {
    head += `${name}: `;
    const from = utf8.encode(head).length;
    if (isCookie(name)) covered.push([from, utf8.encode(value).length]);
    head += `${value}\r\n`;
  }
  const start = utf8.encode(`${head}\r\n`);
  const bytes = new Uint8Array(start.length + body.length);
  bytes.set(start);
  bytes.set(body, start.length);
  return {
    bytes,
    raw: { size: bytes.length, head: start.length, ...(covered.length && { covered }) },
  };
}

interface FakeStep {
  step: ReplyStep;
  bytes: Uint8Array;
  raw: Uint8Array;
  isCovered: boolean;
  isRawCovered: boolean;
}

/** One that came, as the real host tells it and keeps it */
function stepOf(reply: FakeRedirect, request: SentRequest, sentAt: number, tookMs = 0): FakeStep {
  const { status = 200, reason = 'OK', covered, times } = reply;
  const headers = Object.entries(reply.headers ?? {}).flatMap(([name, value]) =>
    [value].flat().map((one): [string, string] => [name, one])
  );
  const { body = '' } = reply;
  const bytes = typeof body === 'string' ? utf8.encode(body) : body;
  const { bytes: whole, raw } = rawOf(`HTTP/1.1 ${status} ${reason}`, headers, bytes);
  const isCovered = covered !== undefined;
  const step: ReplyStep = {
    http: '1.1',
    status,
    reason,
    headers: headers.map(([name, value]) => ({
      name,
      value,
      ...(isCookie(name) && { isCovered: true }),
    })),
    size: bytes.length,
    raw,
    sentAt,
    tookMs,
    times: { connect: 0, send: 0, wait: tookMs, receive: 0, ...times },
    address: request.address,
    request,
    ...(covered && { covered }),
  };
  return {
    step,
    bytes,
    raw: whole,
    isCovered,
    isRawCovered: isCovered || raw.covered !== undefined,
  };
}

const locationOf = ({ headers = {} }: FakeRedirect): string => {
  const [, value] = Object.entries(headers).find(([name]) => /^location$/i.test(name)) ?? [];
  const [first] = [value ?? ''].flat();
  return first;
};

const cookiesOf = ({ headers, address }: ReplyStep): ReplyCookie[] =>
  headers.flatMap(({ name, value }) => (isCookie(name) ? [{ value, address }] : []));

class Stopped extends Error {
  readonly error: Omit<RequestError, 'wasSent'>;

  constructor(error: Omit<RequestError, 'wasSent'>) {
    super(error.code);
    this.error = error;
  }
}

/** The bytes of some pieces, and the secrets' nodes they are made with */
function readPieces(
  pieces: readonly RequestPiece[],
  place: RequestPlace,
  nodeValue: (node: string, port: string) => FakeValue | undefined
): { parts: { text: string; madeWith: string[] }[] } {
  const parts = pieces.map(piece => {
    if ('text' in piece) return { text: piece.text, madeWith: [] };
    if ('bytes' in piece)
      return { text: new TextDecoder().decode(fromBase64(piece.bytes)), madeWith: [] };
    if ('node' in piece) {
      const found = nodeValue(piece.node, piece.port);
      if (!found) throw new Stopped({ code: 'noValue', node: piece.node, place });
      const { value, madeWith = [] } = found;
      return {
        text: typeof value === 'string' ? value : new TextDecoder().decode(value),
        madeWith,
      };
    }
    const inner = readPieces(piece.of, place, nodeValue).parts;
    const text = inner.map(part => part.text).join('');
    const written = {
      base64: () => bytesToBase64(utf8.encode(text)),
      percent: () => encodeURIComponent(text),
      form: () => new URLSearchParams([['', text]]).toString().slice(1),
      json: () => JSON.stringify(text).slice(1, -1),
      xml: () => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`),
    }[piece.as]();
    return { text: written, madeWith: inner.flatMap(part => part.madeWith) };
  });
  return { parts };
}

/**
 * `answer` says what the server does with each request. `nodeValue` is the engine: without it no
 * node has a value
 */
export function fakeRequests({
  answer = () => ({}),
  nodeValue = () => undefined,
  now = Date.now,
}: {
  answer?: (request: SentRequest) => FakeReply;
  nodeValue?: (node: string, port: string) => FakeValue | undefined;
  now?: () => number;
} = {}): FakeRequests {
  const sent: SentRequest[] = [];
  const questions: RequestQuestion[] = [];
  const approvals = new Map<string, RequestApproval[]>();
  const fromValues = new Set<string>();
  const bodies = new Map<string, { redirects: FakeStep[]; last: FakeStep }>();
  const cancels = new Map<string, () => void>();
  /** Those with no answer yet, and what was answered for the same request before */
  const open = new Map<string, { owner: string; allowed: RequestApproval }>();
  let serial = 0;

  const ownerOf = ({ doc, docPath }: OfDocument) => `${doc} ${docPath}`;
  const keptFor = (owner: string, target: RequestTarget) =>
    (approvals.get(owner) ?? []).find(kept => isSameTarget(kept.target, target));

  function keep(owner: string, { target, secrets, files, near }: RequestApproval): void {
    const all = approvals.get(owner) ?? [];
    approvals.set(owner, all);
    let kept = all.find(one => isSameTarget(one.target, target));
    if (!kept) all.push((kept = { target, secrets: [], files: [], near: [] }));
    const { secrets: old } = kept;
    kept.secrets.push(...secrets.filter(use => !old.some(one => isSameUse(one, use))));
    kept.files = [...new Set([...kept.files, ...files])];
    kept.near = [...new Set([...kept.near, ...near])];
  }

  function look({ request, secrets: names }: SendRequest) {
    const uses: SecretUse[] = [];
    const read = (pieces: readonly RequestPiece[], place: RequestPlace) => {
      const parts = readPieces(pieces, place, nodeValue).parts.map(({ text, madeWith }) => {
        const secrets = [...new Set(madeWith)].map(node => {
          if (!names[node]) throw new Stopped({ code: 'badRequest' });
          return names[node];
        });
        for (const secret of secrets)
          if (!uses.some(use => isSameUse(use, { secret, place }))) uses.push({ secret, place });
        const part: SentPart = secrets.length ? { secrets } : { text };
        return { text, part };
      });
      return { text: parts.map(({ text }) => text).join(''), parts: parts.map(({ part }) => part) };
    };

    const address = read(request.address, { in: 'address' });
    if (uses.length)
      throw new Stopped({ code: 'secretInAddress', secrets: uses.map(use => use.secret) });
    const url = URL.parse(address.text);
    if (!url) throw new Stopped({ code: 'badAddress' });
    const target = targetOf(address.text);
    if (!target) throw new Stopped({ code: 'badScheme' });
    const headers: SentHeader[] = request.headers.map(({ name, value }) => {
      const place: RequestPlace = { in: 'header', name };
      const { text, parts } = read(value, place);
      if (/[\r\n\0]/.test(text) || !/^[!#$%&'*+.^_`|~\w-]+$/.test(name))
        throw new Stopped({ code: 'badHeader', place });
      if (/^(content-length|transfer-encoding|connection)$/i.test(name))
        throw new Stopped({ code: 'ownHeader', place });
      return { name, value: parts };
    });
    const body = request.body && read(request.body, { in: 'body' });
    const near = nearOf(target.host);
    if (uses.length && target.scheme === 'http' && near?.place !== 'computer')
      throw new Stopped({ code: 'secretOverHttp', secrets: uses.map(use => use.secret) });
    const hasSecret = uses.some(use => use.place.in === 'body');
    const size = body && utf8.encode(body.text).length;
    const request_: SentRequest = {
      version: SENT_REQUEST_VERSION,
      method: request.method,
      address: url.href,
      headers: [{ name: 'Host', value: [{ text: url.host }] }, ...headers],
      ...(body && { body: { parts: body.parts, ...(!hasSecret && { size }) } }),
    };
    const written = writtenOf(request.address);
    const allowed = usesFor(uses, request.method, written.path);
    return { target, uses, allowed, near, size, isTyped: !!written.target, sent: request_ };
  }

  /** What has no answer yet; undefined when all has */
  function questionOf(
    call: SendRequest,
    { target, uses, allowed, near, size, isTyped, sent }: ReturnType<typeof look>,
    given?: { allowed: RequestApproval }
  ): RequestQuestion | undefined {
    const owner = ownerOf(call);
    const known = [keptFor(owner, target), given?.allowed].filter(one => one !== undefined);
    const secrets = uses.filter(
      (_, at) => !known.some(k => k.secrets.some(one => isSameUse(one, allowed[at])))
    );
    const files = call.files.filter(file => !known.some(k => k.files.includes(file)));
    const isNear = near && !known.some(k => k.near.includes(near.place));
    const isSome = secrets.length > 0 || files.length > 0 || isNear;
    const isNewHost = !known.length && (isSome || isTyped || !fromValues.has(owner));
    if (!isNewHost && !isSome) return undefined;
    const { method, address } = sent;
    const question: RequestQuestion = {
      id: `q${++serial}`,
      target,
      method,
      address,
      ...(size !== undefined && { size }),
      secrets: uses,
      files: call.files,
      asks: {
        ...(isNewHost && { isNewHost }),
        ...(secrets.length && { secrets }),
        ...(files.length && { files }),
        ...(isNear && { near }),
      },
    };
    questions.push(question);
    open.set(question.id, {
      owner,
      allowed: { target, secrets: allowed, files: call.files, near: near ? [near.place] : [] },
    });
    return question;
  }

  async function send(call: SendRequest): Promise<SendResult> {
    let wasSent = false;
    try {
      const looked = look(call);
      let given;
      if (call.answer) {
        given = open.get(call.answer.question);
        open.delete(call.answer.question);
        if (given?.owner !== ownerOf(call) || !isSameTarget(given.allowed.target, looked.target))
          throw new Stopped({ code: 'badAnswer' });
        if (call.answer.allow === 'always') keep(given.owner, given.allowed);
      }
      const ask = questionOf(call, looked, given);
      if (ask) return { ask };
      const cancelled = new Promise<never>((_, reject) => {
        cancels.set(call.id, () => reject(new Stopped({ code: 'cancelled' })));
      });
      const tell = (progress: Omit<RequestProgress, 'id'>) =>
        host.onBmRequestProgress?.({ id: call.id, ...progress });
      tell({ state: 'connecting', done: 0 });
      const sentAt = now();
      wasSent = true;
      sent.push(looked.sent);
      const made = answer(looked.sent);
      const { until, error, stoppedAt, cookies = [] } = made;
      tell({ state: 'waiting', done: 0 });
      await Promise.race([until, cancelled]);
      if (error) return { error: { wasSent, ...error } };
      let request = looked.sent;
      const redirects = (made.redirects ?? []).map(one => {
        const step = stepOf({ status: 302, reason: 'Found', ...one }, request, sentAt);
        request = { ...request, address: new URL(locationOf(one), request.address).href };
        return step;
      });
      const last = stepOf(made, request, sentAt, now() - sentAt);
      const limit = call.request.options?.replyLimit ?? REPLY_LIMIT;
      const { size } = last.step;
      const all = redirects.reduce((sum, { step }) => sum + step.size, size);
      if (all > limit) throw new Stopped({ code: 'replyTooLarge', limit });
      tell({ state: 'receiving', done: size, total: size });
      bodies.set(call.id, { redirects, last });
      const set = [...cookies, ...[...redirects, last].flatMap(({ step }) => cookiesOf(step))];
      const reply: HttpReply = {
        version: HTTP_REPLY_VERSION,
        ...last.step,
        ...(redirects.length && { redirects: redirects.map(({ step }) => step) }),
        ...(set.length && { cookies: set }),
        ...(stoppedAt && { stoppedAt }),
      };
      return { reply };
    } catch (error) {
      if (!(error instanceof Stopped)) throw error;
      return { error: { wasSent, ...error.error } };
    } finally {
      cancels.delete(call.id);
    }
  }

  function keptOf(id: string, part?: ReplyPart): FakeStep | undefined {
    const kept = bodies.get(id);
    return typeof part === 'object' ? kept?.redirects[part.redirect] : kept?.last;
  }

  function other(call: Exclude<RequestCall, SendRequest>): object {
    const refuse = (refused: RequestRefusal['refused']): RequestRefusal => ({ refused });
    switch (call.op) {
      case 'cancel':
        cancels.get(call.id)?.();
        return { ok: true };
      case 'body': {
        const { id, offset, length, part } = call;
        const kept = keptOf(id, part);
        if (!kept) return refuse('notThere');
        const from = part ? kept.raw : kept.bytes;
        return { base64: bytesToBase64(from.subarray(offset, offset + length)) };
      }
      case 'file': {
        const { id, part } = call;
        const kept = keptOf(id, part);
        if (!kept) return refuse('notThere');
        if (part ? kept.isRawCovered : kept.isCovered) return refuse('isCovered');
        return { file: `f${++serial}`, size: (part ? kept.raw : kept.bytes).length };
      }
      case 'drop':
        bodies.delete(call.id);
        return { ok: true };
      case 'approvals':
        return {
          approvals: approvals.get(ownerOf(call)) ?? [],
          ...(fromValues.has(ownerOf(call)) && { fromValues: true }),
        };
      case 'allow':
        for (const { method, address, secrets, files } of call.own) {
          const { target, path } = writtenOf(address);
          if (!target) continue;
          const own = usesFor(secrets, method, path);
          keep(ownerOf(call), { target, secrets: own, files, near: ['network', 'computer'] });
        }
        if (call.fromValues) fromValues.add(ownerOf(call));
        return { ok: true };
      case 'forget': {
        const { target } = call;
        const all = approvals.get(ownerOf(call)) ?? [];
        if (target === 'fromValues') fromValues.delete(ownerOf(call));
        else
          approvals.set(
            ownerOf(call),
            all.filter(kept => !isSameTarget(kept.target, target))
          );
        return { ok: true };
      }
    }
  }

  const host: FakeRequests = {
    sent,
    questions,
    approvals,
    fromValues,
    bmRequests: async call => {
      const reply = call.op === 'send' ? await send(call) : other(call);
      return reply as Awaited<ReturnType<RequestsHost['bmRequests']>>;
    },
  };
  return host;
}

/** A request with nothing but an address */
export const simpleRequest = (address: string, rest: Partial<HttpRequest> = {}): HttpRequest => ({
  version: 1,
  method: 'GET',
  address: [{ text: address }],
  headers: [],
  ...rest,
});

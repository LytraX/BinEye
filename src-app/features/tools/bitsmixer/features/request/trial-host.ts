/**
 * The host of this trial: it stands where none that sends is there yet, answers by the address it
 * is given, and sends nothing. It goes as the real one comes.
 */
import type { HttpReply, SentRequest } from '@shared/format/bitsmixer/request';
import { allOf } from '@shared/tools/bitsmixer/projection/request-own';
import {
  isRequestRefused,
  requests,
  type RequestPiece,
  type RequestsHost,
} from '@shared/tools/bitsmixer/requests';
import {
  fakeRequests,
  type FakeReply,
  type FakeValue,
} from '@shared/tools/bitsmixer/requests-test-utils';
import { OTHER_COOKIES } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { readCookieText } from '@shared/tools/bitsmixer/reply-cookies';
import { hexToBytes } from '@shared/utils/hex';
import { runtime } from '@/bitsmixer/engine/runtime';
import { flushInputs } from '@/bitsmixer/features/document/input-flush';
import { coversInto } from '@/bitsmixer/features/secrets/covers';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { allSheets, onDocumentLoaded } from '@/bitsmixer/stores/sheets-store';
import { useSourceStore } from '@/bitsmixer/stores/source-store';
import { readOutput } from './read-output';
import { ownCall } from './tell-own';

const SLOW_MS = 20_000;

/** The one that is being sent: the stand-in shows a server the names of secrets, never their values */
let sending = { id: '', cookies: '' };
/** The large replies' */
const bodies = new Map<string, Uint8Array>();

const json = (value: unknown, status = 200, reason = 'OK'): FakeReply => ({
  status,
  reason,
  headers: { 'Content-Type': 'application/json', Server: 'trial', 'Cache-Control': 'no-store' },
  body: JSON.stringify(value, null, 2),
});

const PAGE = `<!doctype html>
<html lang="en">
  <head><title>Not found</title></head>
  <body>
    <h1>404: there is nothing here</h1>
    <p>This page is the trial's own.</p>
  </body>
</html>
`;

const ITEMS = {
  items: [
    { id: 101, name: 'Anchor', price: 12.5, inStock: true },
    { id: 102, name: 'Compass', price: 48, inStock: false },
    { id: 103, name: 'Lantern', price: 7.25, inStock: true },
  ],
  page: 1,
  pages: 4,
};

const textOf = (parts: SentRequest['headers'][number]['value']): string =>
  parts
    .map(part =>
      'text' in part ? part.text : 'secrets' in part ? `<${part.secrets.join(', ')}>` : '<bytes>'
    )
    .join('');

/** What a request asked for, sent back */
function echo({ method, address, headers, body }: SentRequest): FakeReply {
  const url = new URL(address);
  return json({
    method,
    path: url.pathname,
    parameters: Object.fromEntries(url.searchParams),
    headers: Object.fromEntries(headers.map(({ name, value }) => [name, textOf(value)])),
    ...(body?.parts && { body: textOf(body.parts) }),
  });
}

/** What a session of `/login` looks like: a server knows its own after BinEye was closed as well */
const SESSION = /^[0-9a-f]{32}-ada$/;
/** Those that `/logout` ended */
const ended = new Set<string>();

const ORDERS = {
  orders: [
    { id: 5001, item: 'Lantern', amount: 2 },
    { id: 5002, item: 'Anchor', amount: 1 },
  ],
};

/** The part of the trial that knows its users by a cookie */
function signedIn(path: string): FakeReply | undefined {
  if (path === '/login') {
    const sid = `${crypto.randomUUID().replace(/-/g, '')}-ada`;
    const reply = json({ welcome: 'Ada' });
    const set = [`sid=${sid}; Path=/; Secure; HttpOnly`, 'theme=dark; Path=/; Max-Age=86400'];
    return { ...reply, headers: { ...reply.headers, 'Set-Cookie': set } };
  }
  const given = readCookieText(sending.cookies, '').find(({ name }) => name === 'sid')?.value;
  const isKnown = given !== undefined && SESSION.test(given) && !ended.has(given);
  if (!['/me', '/orders', '/session', '/logout'].includes(path)) return undefined;
  if (!isKnown) return json({ error: 'Sign in first' }, 401, 'Unauthorized');
  if (path === '/me') return json({ id: 7, name: 'Ada', language: 'en' });
  if (path === '/orders') return json(ORDERS);
  // A secret that comes back
  if (path === '/session') return { ...json({ session: given }), covered: [] };
  ended.add(given);
  const reply = json({ goodbye: 'Ada' });
  return { ...reply, headers: { ...reply.headers, 'Set-Cookie': 'sid=; Path=/; Max-Age=0' } };
}

/** As many MiB as the address says, each line another */
function large(mib: number): FakeReply {
  const line = new TextEncoder().encode('0123456789abcdef'.repeat(4).slice(1));
  const body = new Uint8Array(mib << 20).fill(10);
  for (let at = 0; at < body.length; at += 64) body.set(line, at);
  return { headers: { 'Content-Type': 'text/plain', Server: 'trial' }, body };
}

function answer(request: SentRequest): FakeReply {
  const reply = replyTo(request);
  const { id } = sending;
  if (reply.body instanceof Uint8Array) bodies.set(id, reply.body);
  return reply;
}

function replyTo(request: SentRequest): FakeReply {
  const { hostname, pathname, searchParams } = new URL(request.address);
  if (hostname.startsWith('gone.')) return { error: { code: 'noConnection', wasSent: false } };
  if (hostname.startsWith('moved.'))
    return {
      error: { code: 'noConnection', wasSent: true, server: 'https://login.example.com' },
    };
  if (hostname.startsWith('slow.'))
    return { ...json(ITEMS), until: new Promise(resolve => setTimeout(resolve, SLOW_MS)) };
  if (pathname === '/missing')
    return {
      status: 404,
      reason: 'Not Found',
      headers: { 'Content-Type': 'text/html; charset=utf-8', Server: 'trial' },
      body: PAGE,
    };
  if (pathname === '/large') return large(Math.min(Number(searchParams.get('mib')) || 1, 256));
  const isList = request.method === 'GET' && pathname === '/items';
  const reply = signedIn(pathname) ?? (isList ? json(ITEMS) : echo(request));
  // As long as a near server takes, so that the node is seen sending
  return { ...reply, until: new Promise(resolve => setTimeout(resolve, 350)) };
}

type Wired = Extract<RequestPiece, { node: string }>;
const wiredIn = (pieces: readonly RequestPiece[]): Wired[] =>
  pieces.flatMap(piece => ('node' in piece ? [piece] : 'as' in piece ? wiredIn(piece.of) : []));

const values = new Map<string, FakeValue>();
const keyOf = (node: string, port: string) => `${node} ${port}`;
const fake = fakeRequests({ answer, nodeValue: (node, port) => values.get(keyOf(node, port)) });

function plainText(piece: RequestPiece): string {
  if ('text' in piece) return piece.text;
  const value = 'node' in piece ? values.get(keyOf(piece.node, piece.port))?.value : '';
  return value instanceof Uint8Array ? new TextDecoder().decode(value) : (value ?? '');
}

/** As a near server's: all that isn't the reply's wait takes no longer than this */
function withTimes(reply: HttpReply): HttpReply {
  const { protocol, pathname } = new URL(reply.address);
  const times = {
    name: 4.218,
    connect: 11.904,
    ...(protocol === 'https:' && { tls: 24.377 }),
    send: 0.246,
    receive: 1.512,
  };
  const wait = Object.values(times).reduce((left, ms) => left - ms, reply.tookMs);
  return {
    ...reply,
    times: { ...times, wait },
    raw: { ...reply.raw, ...(pathname === '/chunks' && { isJoined: true }) },
  };
}

/** The trial's switch: an Input of this name with "yes" in it */
const SWITCH = 'From somebody else';

function isForeign(): boolean {
  flushInputs();
  const { sources } = useSourceStore.getState();
  return allSheets()
    .flatMap(({ nodes }) => nodes)
    .some(node => {
      if (node.kind !== 'input' || node.name !== SWITCH) return false;
      const value = sources[node.source]?.value;
      if (!value) return false;
      const bytes = 'hex' in value ? hexToBytes(value.hex) : null;
      const text = 'text' in value ? value.text : bytes && new TextDecoder().decode(bytes);
      return text?.trim().toLowerCase() === 'yes';
    });
}

/** The document the switch was last read for, and what it said */
let read = '';

/**
 * A document is the user's own, as if they had typed all it was opened with on this computer, unless
 * the switch is on: then nothing of it is allowed yet
 */
async function readSwitch(): Promise<void> {
  const { docId: doc, path } = useDocStore.getState();
  const owner = { doc, docPath: path ?? '' };
  const isSomebodys = isForeign();
  const now = JSON.stringify([owner, isSomebodys]);
  if (now === read) return;
  read = now;
  if (isSomebodys) {
    const said = await requests({ op: 'approvals', ...owner }, fake);
    const approvals = said && !isRequestRefused(said) ? said.approvals : [];
    const targets = [...approvals.map(({ target }) => target), 'fromValues' as const];
    for (const target of targets) await fake.bmRequests({ op: 'forget', target, ...owner });
  } else {
    const all = ownCall((_, goal) => allOf(goal));
    if (all) await fake.bmRequests(all);
  }
}
onDocumentLoaded(() => void readSwitch());

/** It reads what is wired in before it asks or sends: the page's own engine has no other way */
export function trialHost(request = ''): RequestsHost {
  const host: RequestsHost = {
    bmRequests: async call => {
      await readSwitch();
      fake.onBmRequestProgress = progress => host.onBmRequestProgress?.(progress);
      if (call.op === 'file') {
        const opened = await fake.bmRequests(call);
        const bytes = bodies.get(call.id);
        if (isRequestRefused(opened) || !bytes) return opened;
        const client = await runtime.ensureClient();
        const { file } = await client.openFile(new File([bytes as Uint8Array<ArrayBuffer>], ''));
        return { file, size: bytes.length };
      }
      if (call.op === 'drop') bodies.delete(call.id);
      if (call.op === 'send') {
        const { address, headers, body = [] } = call.request;
        const pieces = [address, ...headers.map(({ value }) => value), body].flatMap(wiredIn);
        const madeWith = [...coversInto(request)];
        for (const { node, port } of pieces) {
          const sent = node.startsWith(`${request}~sent~`);
          const port_ = sent ? node.slice(`${request}~sent~`.length).replace('~', ':') : 'body';
          const to = port_ === OTHER_COOKIES ? 'cookies' : port_;
          const secrets = [...coversInto(request, { node: request, port: to })];
          const value = await readOutput(node, port, madeWith);
          values.set(keyOf(node, port), { value, madeWith: secrets });
        }
        const cookie = headers.find(({ name }) => name.toLowerCase() === 'cookie');
        sending = { id: call.id, cookies: (cookie?.value ?? []).map(plainText).join('') };
      }
      const result = await fake.bmRequests(call);
      return 'reply' in result ? { ...result, reply: withTimes(result.reply) } : result;
    },
  };
  return host;
}

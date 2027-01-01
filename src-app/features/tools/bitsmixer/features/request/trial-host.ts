/**
 * The host of this trial: it stands where none that sends is there yet, answers by the address it
 * is given, and sends nothing. It goes as the real one comes.
 */
import type { HttpReply, SentRequest } from '@shared/format/bitsmixer/request';
import type { RequestPiece, RequestsHost } from '@shared/tools/bitsmixer/requests';
import {
  fakeRequests,
  type FakeReply,
  type FakeValue,
} from '@shared/tools/bitsmixer/requests-test-utils';
import { coversInto } from '@/bitsmixer/features/secrets/covers';
import { readOutput } from './read-output';

const SLOW_MS = 20_000;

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

function answer(request: SentRequest): FakeReply {
  const { hostname, pathname } = new URL(request.address);
  if (hostname.startsWith('gone.')) return { error: { code: 'noConnection', wasSent: false } };
  if (hostname.startsWith('slow.'))
    return { ...json(ITEMS), until: new Promise(resolve => setTimeout(resolve, SLOW_MS)) };
  if (pathname === '/missing')
    return {
      status: 404,
      reason: 'Not Found',
      headers: { 'Content-Type': 'text/html; charset=utf-8', Server: 'trial' },
      body: PAGE,
    };
  const isList = request.method === 'GET' && pathname === '/items';
  const reply = isList ? json(ITEMS) : echo(request);
  // As long as a near server takes, so that the node is seen sending
  return { ...reply, until: new Promise(resolve => setTimeout(resolve, 350)) };
}

type Wired = Extract<RequestPiece, { node: string }>;
const wiredIn = (pieces: readonly RequestPiece[]): Wired[] =>
  pieces.flatMap(piece => ('node' in piece ? [piece] : 'as' in piece ? wiredIn(piece.of) : []));

const values = new Map<string, FakeValue>();
const keyOf = (node: string, port: string) => `${node} ${port}`;
const fake = fakeRequests({ answer, nodeValue: (node, port) => values.get(keyOf(node, port)) });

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

/** It reads what is wired in before it asks or sends: the page's own engine has no other way */
export function trialHost(request: string): RequestsHost {
  const host: RequestsHost = {
    bmRequests: async call => {
      fake.onBmRequestProgress = progress => host.onBmRequestProgress?.(progress);
      if (call.op === 'send') {
        const { address, headers, body = [] } = call.request;
        const pieces = [address, ...headers.map(({ value }) => value), body].flatMap(wiredIn);
        const madeWith = [...coversInto(request)];
        for (const { node, port } of pieces) {
          const sent = node.startsWith(`${request}~sent~`);
          const to = sent ? node.slice(`${request}~sent~`.length).replace('~', ':') : 'body';
          const secrets = [...coversInto(request, { node: request, port: to })];
          const value = await readOutput(node, port, madeWith);
          values.set(keyOf(node, port), { value, madeWith: secrets });
        }
      }
      const result = await fake.bmRequests(call);
      return 'reply' in result ? { ...result, reply: withTimes(result.reply) } : result;
    },
  };
  return host;
}

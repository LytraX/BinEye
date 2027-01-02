/** Made-up replies, and the sources that a document has of them */
import type { HttpReply, ReplyStep } from '../../format/bitsmixer/request';
import type { EmbeddedDataDoc } from '../../format/bitsmixer/schema';
import { replyToStore } from './stored-reply';

const utf8 = new TextEncoder();

export const HEAD = 'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\n\r\n';
export const BODY = 'one two three';

export const step = (fields: Partial<ReplyStep> = {}): ReplyStep => ({
  ...{ http: '1.1', status: 200, reason: 'OK' },
  headers: [{ name: 'Content-Type', value: 'text/plain' }],
  size: BODY.length,
  raw: { size: HEAD.length + BODY.length, head: HEAD.length },
  ...{ sentAt: 1_800_000_000_000, tookMs: 42 },
  times: { connect: 1, send: 0.2, wait: 40, receive: 0.5 },
  address: 'https://api.example.com/items',
  ip: '192.0.2.7',
  certificates: ['AAAA'],
  request: { version: 1, method: 'GET', address: 'https://api.example.com/items', headers: [] },
  ...fields,
});
export const reply = (fields: Partial<HttpReply> = {}): HttpReply => ({
  version: 1,
  ...step(),
  ...fields,
});

export const KEY = { key: '1:abc', hadCookies: false };

/** The source that a document would have of it, and its bytes */
export function stored(
  one: HttpReply,
  redirects?: readonly Uint8Array[],
  body = BODY,
  of = KEY,
  id = 'reply-1'
) {
  const made = replyToStore(one, { head: utf8.encode(HEAD), redirects }, of);
  if (!made) throw new Error('not kept');
  const entry = new Uint8Array([...utf8.encode(body), ...made.rest]);
  const ref: EmbeddedDataDoc & { reply: unknown } = {
    ...{ id, kind: 'data', kindVersion: 1, mode: 'embedded', masking: null },
    ...{ size: entry.length, entry: `sources/${id}/1.bin` },
    reply: JSON.parse(JSON.stringify(made.record)),
  };
  return { ...made, entry, ref };
}

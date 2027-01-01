import type { EmbeddedDataDoc } from '../../format/bitsmixer/schema';
import type { HttpReply } from '../../format/bitsmixer/request';
import {
  readStoredReply,
  REPLY_REST_MAX,
  STORED_REPLY_MAX,
  type StoredReply,
} from '../../format/bitsmixer/stored-reply';
import { bytesToBase64 } from '../../utils/base64';
import { hexToBytes } from '../../utils/hex';
import type { BmInputValue } from './client/types';
import { replyOfStored, replyToStore, storedValues } from './stored-reply';
import { BODY, HEAD, KEY, reply, step, stored } from './stored-reply-test-utils';

const utf8 = new TextEncoder();
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const SECRET = 'sid=9f8e7d';

const store = (one: HttpReply, redirects?: readonly Uint8Array[], of = KEY) =>
  replyToStore(one, { head: utf8.encode(HEAD), redirects }, of);

const ENTRY = { entry: { doc: 'd', name: 'sources/reply-1/1.bin', mask: null } };

/** What the engine makes of an entry with a patch over it */
function bytesOf(value: BmInputValue | undefined, entry: Uint8Array): string {
  if (!value || !('entry' in value)) throw new Error('no entry');
  const out: number[] = [];
  let at = 0;
  for (const piece of value.patch ?? []) {
    out.push(...entry.subarray(at, piece.at), ...hexToBytes(piece.hex));
    at = piece.at + piece.delete;
  }
  return text(new Uint8Array([...out, ...entry.subarray(at)]));
}

function opened(made: ReturnType<typeof stored>) {
  const read = readStoredReply(made.ref);
  if (!read || !('reply' in read)) throw new Error(JSON.stringify(read));
  const values = storedValues(read.reply, ENTRY, made.rest);
  if (!values) throw new Error('no values');
  return { read: read.reply, values };
}

it('a reply comes back from its source with its body, and as it came', () => {
  const made = stored(reply());
  const { read, values } = opened(made);
  expect(text(made.entry)).toBe(BODY + HEAD);
  expect(bytesOf(values.body, made.entry)).toBe(BODY);
  expect(bytesOf(values.raw, made.entry)).toBe(HEAD + BODY);
  expect(values).toMatchObject({ status: 200, redirects: '', covered: [] });
  expect(JSON.parse(values.headers)).toEqual({ 'Content-Type': 'text/plain' });
  const { raw, ...told } = replyOfStored(read);
  expect(raw).toEqual(reply().raw);
  expect(told).toMatchObject({ certificates: ['AAAA'], ip: '192.0.2.7', tookMs: 42 });
});

it.each([
  ['in two', [BODY.slice(0, 4), BODY.slice(4)]],
  ['in one', [BODY]],
  ['with an extension', [BODY.slice(0, 1), BODY.slice(1)], ';name=1'],
  ['without data', []],
])('the lines of its chunks go back between them, %s', (_, chunks, more = '') => {
  const body = chunks.join('');
  const lines = chunks.map(chunk => [`${chunk.length.toString(16)}${more}\r\n`, chunk, '\r\n']);
  const end = '0\r\nX-Sum: 1\r\n\r\n';
  const whole = HEAD + lines.flat().join('') + end;
  const around = lines.map(([size, , after]) => size + after).join('') + end;
  const made = stored(
    reply({
      size: body.length,
      raw: {
        size: whole.length,
        head: HEAD.length,
        aroundChunks: bytesToBase64(utf8.encode(around)),
      },
    }),
    [],
    body
  );
  const { values } = opened(made);
  expect(bytesOf(values.raw, made.entry)).toBe(whole);
  expect(bytesOf(values.body, made.entry)).toBe(body);
});

it('each redirect is as it came, its bytes after the rest', () => {
  const ways = ['HTTP/1.1 302 Found\r\n\r\n', 'HTTP/1.1 307 Again\r\n\r\nbody'];
  const redirects = ways.map(way => step({ status: 302, raw: { size: way.length, head: 20 } }));
  const { values, read } = opened(
    stored(
      reply({ redirects }),
      ways.map(way => utf8.encode(way))
    )
  );
  expect(values.redirects?.split('\n').map(line => text(hexToBytes(line)))).toEqual(ways);
  expect(replyOfStored(read).redirects).toHaveLength(2);
});

it('nothing is kept of a reply that a secret came back in', () => {
  expect(store(reply({ covered: ['API_KEY'] }))).toBeNull();
  expect(store(reply({ covered: [] }))).toBeNull();
});

it('of a redirect that one came back in, only when it was and how large', () => {
  const way = `HTTP/1.1 302 ${SECRET}\r\n\r\n`;
  const covered = step({
    covered: ['API_KEY'],
    reason: SECRET,
    address: `https://x.example/${SECRET}`,
    headers: [{ name: 'Location', value: SECRET }],
    certificates: [SECRET],
  });
  const made = stored(reply({ redirects: [covered] }), [utf8.encode(way)]);
  expect(JSON.stringify(made.record) + text(made.entry)).not.toContain(SECRET);
  const { values, read } = opened(made);
  expect(read.redirects).toEqual([
    {
      ...{ isCovered: true, http: '1.1', status: 200, size: BODY.length },
      ...{ sentAt: covered.sentAt, tookMs: 42, times: covered.times },
    },
  ]);
  expect(values.redirects).toBeUndefined();
  expect(bytesOf(values.raw, made.entry)).toBe(HEAD + BODY);
});

it('cookies are in no part of it, nor what they came in', () => {
  const headers = [
    { name: 'X-First', value: '1' },
    { name: 'Set-Cookie', value: SECRET, isCovered: true as const },
  ];
  const cookies = [{ value: SECRET, address: 'https://api.example.com' }];
  const raw = { size: 90, head: HEAD.length, covered: [[40, 10] as [number, number]] };
  const made = stored(
    reply({ headers, cookies, raw, redirects: [step({ headers, raw })] }),
    [utf8.encode(SECRET)],
    BODY,
    { key: '1:abc', hadCookies: true }
  );
  expect(JSON.stringify(made.record)).not.toContain(SECRET);
  expect(text(made.entry)).toBe(BODY);
  const { values } = opened(made);
  expect(JSON.parse(values.headers)).toEqual({ 'X-First': '1', 'Set-Cookie': '(covered)' });
  expect([values.raw, values.cookies, values.redirects]).toEqual(Array(3).fill(undefined));
  expect(bytesOf(values.body, made.entry)).toBe(BODY);
});

it('a header that is covered is enough, also where the host names no stretch of it', () => {
  const headers = [{ name: 'Set-Cookie2', value: SECRET, isCovered: true as const }];
  expect(text(stored(reply({ headers })).entry)).toBe(BODY);
  expect(text(stored(reply({ trailers: headers })).entry)).toBe(BODY);
});

it('what a later host tells besides is in no document', () => {
  const more = { ...reply(), later: SECRET } as HttpReply;
  expect(JSON.stringify(store(more)?.record)).not.toContain(SECRET);
});

it('a body that lost the sizes of its chunks says so', () => {
  const raw = { size: HEAD.length + BODY.length + 9000, head: HEAD.length };
  const { values, read } = opened(stored(reply({ raw })));
  expect(read.raw).toEqual({ head: HEAD.length, isJoined: true });
  expect(values.raw).toBeDefined();
});

it('redirects that are too large leave the rest', () => {
  const size = REPLY_REST_MAX;
  const made = stored(reply({ redirects: [step({ raw: { size, head: 20 } })] }), [
    new Uint8Array(size),
  ]);
  const { values } = opened(made);
  expect(values.redirects).toBeUndefined();
  expect(bytesOf(values.raw, made.entry)).toBe(HEAD + BODY);
});

it('one that says too much besides its body is not kept', () => {
  const certificates = ['A'.repeat(STORED_REPLY_MAX)];
  expect(store(reply({ certificates }))).toBeNull();
});

describe('a source that nobody wrote like this', () => {
  const good = stored(reply());
  const ref = (fields: object) => ({ ...good.ref, ...fields }) as EmbeddedDataDoc;
  const record = (fields: Partial<Record<keyof StoredReply, unknown>>) =>
    ref({ reply: { ...good.record, ...fields } });

  it('without the field there is no reply', () => {
    expect(readStoredReply(ref({ reply: undefined }))).toBeNull();
  });

  it.each([
    ['isn’t there', undefined, 'missing'],
    ['is of a newer BinEye', record({ version: 2 }), 'newer'],
    ['has a newer source', ref({ kindVersion: 9 }), 'newer'],
    ['has another size', ref({ size: 3 }), 'damaged'],
    ['says more of its body', record({ size: BODY.length + 1 }), 'damaged'],
    ['has more before its body', record({ raw: { head: 1e9 } }), 'damaged'],
    ['has less than nothing', record({ size: -1 }), 'damaged'],
    ['has no record', ref({ reply: 7 }), 'damaged'],
    [
      'has edits over it',
      ref({ kindVersion: 2, patch: [{ at: 0, delete: 1, hex: '' }] }),
      'damaged',
    ],
    ['has its bytes in the manifest', ref({ mode: 'inline', form: 'text', value: '' }), 'damaged'],
    ['has another time', record({ sentAt: 1e300 }), 'damaged'],
    ['leads to a file', record({ address: 'file:///c:/x' }), 'damaged'],
  ])('one that %s', (_, source, unread) => {
    expect(readStoredReply(source)).toEqual({ unread });
  });

  it.each([
    ['a size that is no number', 'zz\r\n\r\n0\r\n\r\n'],
    ['more data than there is', 'ff\r\n\r\n0\r\n\r\n'],
    ['less than there is', '1\r\n\r\n0\r\n\r\n'],
    ['no end', 'd\r\n'],
    ['a size below nothing', '-1\r\n\r\n0\r\n\r\n'],
  ])('chunks with %s give no values', (_, around) => {
    const rest = utf8.encode(HEAD + around);
    const raw = { head: HEAD.length, aroundChunks: around.length };
    expect(storedValues({ ...good.record, raw }, ENTRY, rest)).toBeNull();
  });
});

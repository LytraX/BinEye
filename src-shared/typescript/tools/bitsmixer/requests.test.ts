import { sendRequest, requests, type SendRequest, type SendResult } from './requests';
import { fakeRequests, simpleRequest, type FakeReply, type FakeValue } from './requests-test-utils';

const values: Record<string, FakeValue> = {
  token: { value: 's3cret-token', madeWith: ['token'] },
  signed: { value: 'aabbcc', madeWith: ['token'] },
  note: { value: 'a & b' },
};
const nodeValue = (node: string) => values[node];

const call = (
  request: SendRequest['request'],
  rest: Partial<SendRequest> = {}
): Omit<SendRequest, 'op'> => ({
  id: 'r1',
  doc: 'd1',
  docPath: '/a.bitsmixer.bineye',
  request,
  secrets: { token: 'API_TOKEN' },
  files: [],
  ...rest,
});

const asked = (result: SendResult | undefined) => {
  if (!result || !('ask' in result)) throw new Error(`no question: ${JSON.stringify(result)}`);
  return result.ask;
};
const failed = (result: SendResult | undefined) =>
  result && 'error' in result ? result.error : undefined;
const replied = (result: SendResult | undefined) =>
  result && 'reply' in result ? result.reply : undefined;

const withToken = simpleRequest('https://api.example.com/v1', {
  headers: [{ name: 'Authorization', value: [{ text: 'Bearer ' }, { node: 'token', port: '' }] }],
});

describe('requests', () => {
  it('sends nothing before the user answered, and then once', async () => {
    const host = fakeRequests({ nodeValue, answer: () => ({ body: '{}' }) });
    const ask = asked(await sendRequest(call(withToken), {}, host));
    expect(ask.asks).toEqual({
      isNewHost: true,
      secrets: [{ secret: 'API_TOKEN', place: { in: 'header', name: 'Authorization' } }],
    });
    expect(host.sent).toHaveLength(0);

    const answer = { question: ask.id, allow: 'once' } as const;
    const reply = replied(await sendRequest(call(withToken, { answer }), {}, host));
    expect(reply?.status).toBe(200);
    expect(reply?.request.headers.at(-1)?.value).toEqual([
      { text: 'Bearer ' },
      { secrets: ['API_TOKEN'] },
    ]);
    expect(JSON.stringify(reply)).not.toContain('s3cret');
    expect(host.sent).toHaveLength(1);

    // Used up, and "once" keeps nothing
    expect(failed(await sendRequest(call(withToken, { answer }), {}, host))?.code).toBe(
      'badAnswer'
    );
    asked(await sendRequest(call(withToken), {}, host));
    expect(host.sent).toHaveLength(1);
  });

  it('asks again for a secret in another place, and not for what is always allowed', async () => {
    const host = fakeRequests({ nodeValue });
    const ask = asked(await sendRequest(call(withToken), {}, host));
    const answer = { question: ask.id, allow: 'always' } as const;
    await sendRequest(call(withToken, { answer }), {}, host);
    expect(replied(await sendRequest(call(withToken), {}, host))).toBeDefined();

    const other = { ...withToken, body: [{ node: 'signed', port: 'out' }] };
    const again = asked(await sendRequest(call(other), {}, host));
    expect(again.asks).toEqual({ secrets: [{ secret: 'API_TOKEN', place: { in: 'body' } }] });
    const both = { question: again.id, allow: 'always' } as const;
    await sendRequest(call(other, { answer: both }), {}, host);
    expect(replied(await sendRequest(call(other), {}, host))).toBeDefined();
    asked(await sendRequest(call(withToken, { docPath: '/copy.bitsmixer.bineye' }), {}, host));
  });

  it('never asks about what the user put in themselves, until it is taken back', async () => {
    const host = fakeRequests({ nodeValue });
    const document = { doc: 'd1', docPath: '/a.bitsmixer.bineye' };
    const place = { in: 'header', name: 'authorization' } as const;
    const { method, address } = withToken;
    const own = { method, address, secrets: [{ secret: 'API_TOKEN', place }], files: [] };
    const half = { ...own, address: [{ text: 'htt' }] };
    await requests({ op: 'allow', ...document, own: [own, half] }, host);
    expect(replied(await sendRequest(call(withToken), {}, host))).toBeDefined();

    // Its server is the user's, what is in its body isn't
    const other = { ...withToken, body: [{ node: 'signed', port: 'out' }] };
    expect(asked(await sendRequest(call(other), {}, host)).asks).toEqual({
      secrets: [{ secret: 'API_TOKEN', place: { in: 'body' } }],
    });
    const target = { scheme: 'https', host: 'api.example.com', port: 443 } as const;
    await requests({ op: 'forget', ...document, target }, host);
    asked(await sendRequest(call(withToken), {}, host));
  });

  it('keeps a secret in a body for the method and the path, as they are written', async () => {
    const host = fakeRequests({ nodeValue });
    const body = [{ node: 'token', port: '' }];
    const to = (path: string) => [
      { text: 'https://api.example.com/items/' },
      { node: 'note', port: '' },
      { text: path },
    ];
    const sent = simpleRequest('', { method: 'POST', address: to('/comments?a=1'), body });
    const own = {
      ...{ method: 'POST', address: to('/comments?b=2'), files: [] },
      secrets: [{ secret: 'API_TOKEN', place: { in: 'body' } as const }],
    };
    const document = { doc: 'd1', docPath: '/a.bitsmixer.bineye' };
    await requests({ op: 'allow', ...document, own: [own] }, host);
    expect(replied(await sendRequest(call(sent), {}, host))).toBeDefined();
    for (const other of [{ address: to('/public') }, { method: 'PUT' }])
      expect(asked(await sendRequest(call({ ...sent, ...other }), {}, host)).asks).toEqual({
        secrets: [{ secret: 'API_TOKEN', place: { in: 'body' } }],
      });
    expect(await requests({ op: 'approvals', ...document }, host)).toMatchObject({
      approvals: [
        {
          secrets: [
            { place: { in: 'body', for: { method: 'POST', path: '/items/{{}}/comments' } } },
          ],
        },
      ],
    });
  });

  it('asks about each server that a value gives, unless the user made it so', async () => {
    const at: Record<string, string> = { out: 'https://x.example/', here: 'http://localhost/' };
    const host = fakeRequests({ nodeValue: node => values[node] ?? { value: at[node] } });
    const wired = (node: string, rest = {}) => ({
      ...simpleRequest(''),
      address: [{ node, port: '' }, { text: 'items' }],
      ...rest,
    });
    const asks = async (request: SendRequest['request']) =>
      asked(await sendRequest(call(request), {}, host)).asks;
    expect(await asks(wired('out'))).toEqual({ isNewHost: true });
    const document = { doc: 'd1', docPath: '/a.bitsmixer.bineye' };
    const own = { method: 'GET', address: wired('out').address, secrets: [], files: [] };
    await requests({ op: 'allow', ...document, own: [own], fromValues: true }, host);
    expect(replied(await sendRequest(call(wired('out')), {}, host))).toBeDefined();
    expect(await requests({ op: 'approvals', ...document }, host)).toEqual({
      approvals: [],
      fromValues: true,
    });

    const { headers } = withToken;
    expect(await asks(wired('out', { headers }))).toMatchObject({ isNewHost: true });
    expect((await asks(wired('here'))).near?.place).toBe('computer');
    // A value behind the server's name says nothing of where it goes
    const typed = [{ text: 'https://x.example/' }, { node: 'note', port: '' }];
    expect(await asks(simpleRequest('', { address: typed }))).toEqual({ isNewHost: true });
    await requests({ op: 'forget', ...document, target: 'fromValues' }, host);
    expect(await asks(wired('out'))).toEqual({ isNewHost: true });
  });

  it('refuses what no answer can allow', async () => {
    const host = fakeRequests({ nodeValue });
    const errorOf = async (request: SendRequest['request']) =>
      failed(await sendRequest(call(request), {}, host));
    const inAddress = simpleRequest('', {
      address: [{ text: 'https://example.com/?key=' }, { node: 'signed', port: 'out' }],
    });
    expect(await errorOf(inAddress)).toMatchObject({
      code: 'secretInAddress',
      secrets: ['API_TOKEN'],
      wasSent: false,
    });
    const overHttp = { ...withToken, address: [{ text: 'http://example.com/' }] };
    expect(await errorOf(overHttp)).toMatchObject({ code: 'secretOverHttp' });
    const broken = simpleRequest('https://example.com/', {
      headers: [{ name: 'X-A', value: [{ text: 'b\r\nX-C: d' }] }],
    });
    expect(await errorOf(broken)).toMatchObject({ code: 'badHeader' });
    expect(await errorOf(simpleRequest('ftp://example.com/'))).toMatchObject({ code: 'badScheme' });
    expect(host.sent).toHaveLength(0);
  });

  it('cancels one that waits, and says that it may have arrived', async () => {
    const host = fakeRequests({ answer: () => ({ until: new Promise(() => undefined) }) });
    const request = simpleRequest('http://localhost:8080/');
    const ask = asked(await sendRequest(call(request), {}, host));
    expect(ask.asks.near).toEqual({ ip: '127.0.0.1', place: 'computer' });
    const stop = new AbortController();
    const states: string[] = [];
    const answer = { question: ask.id, allow: 'once' } as const;
    const result = sendRequest(
      call(request, { answer }),
      {
        signal: stop.signal,
        onProgress: ({ state }) => {
          states.push(state);
          if (state === 'waiting') setTimeout(() => stop.abort());
        },
      },
      host
    );
    expect(failed(await result)).toEqual({ code: 'cancelled', wasSent: true });
    expect(states).toEqual(['connecting', 'waiting']);
  });

  it('gives the body in pieces, and a covered one never as a file', async () => {
    const host = fakeRequests({ answer: () => ({ body: 'hello', covered: ['API_TOKEN'] }) });
    const request = simpleRequest('https://example.com/');
    const ask = asked(await sendRequest(call(request), {}, host));
    await sendRequest(call(request, { answer: { question: ask.id, allow: 'once' } }), {}, host);
    const piece = { op: 'body', id: 'r1', offset: 1, length: 3 } as const;
    expect(await requests(piece, host)).toEqual({ base64: btoa('ell') });
    expect(await requests({ op: 'file', id: 'r1' }, host)).toEqual({ refused: 'isCovered' });
    const raw = { op: 'file', id: 'r1', part: 'raw' } as const;
    expect(await requests(raw, host)).toEqual({ refused: 'isCovered' });
    await requests({ op: 'drop', id: 'r1' }, host);
    expect(await requests(piece, host)).toEqual({ refused: 'notThere' });
  });

  it('gives the reply as it came, and says where its cookies are', async () => {
    const onTheWay = { value: 'sid=x', address: 'https://example.com/login' };
    const headers = { 'X-A': 'é', 'Set-Cookie': ['a=1', 'b=2; Path=/'] };
    const answer = () => ({ body: 'hi', headers, cookies: [onTheWay] });
    const host = fakeRequests({ answer });
    const request = simpleRequest('https://example.com/');
    const ask = asked(await sendRequest(call(request), {}, host));
    const result = await sendRequest(
      call(request, { answer: { question: ask.id, allow: 'once' } }),
      {},
      host
    );
    if (!result || !('reply' in result)) throw new Error('no reply');
    const { raw } = result.reply;
    const piece = { op: 'body', id: 'r1', part: 'raw', offset: 0, length: raw.size } as const;
    const got = (await requests(piece, host)) as { base64: string };
    const text = atob(got.base64);
    const cookies = ['Set-Cookie: a=1', 'Set-Cookie: b=2; Path=/'];
    expect(text).toBe(['HTTP/1.1 200 OK', 'X-A: \xc3\xa9', ...cookies, '', 'hi'].join('\r\n'));
    const covered = raw.covered?.map(([from, size]) => text.slice(from, from + size));
    expect(covered).toEqual(['a=1', 'b=2; Path=/']);
    const { address } = result.reply;
    expect(result.reply.cookies).toEqual([
      onTheWay,
      { value: 'a=1', address },
      { value: 'b=2; Path=/', address },
    ]);
  });

  it('gives the reply as it came as a file, unless it has cookies', async () => {
    const host = fakeRequests({
      answer: ({ address }) => ({
        body: 'hi',
        ...(address.endsWith('/login') && { headers: { 'Set-Cookie': 'a=1' } }),
      }),
    });
    const files = async (address: string) => {
      const request = simpleRequest(address);
      const first = await sendRequest(call(request), {}, host);
      const answer = first &&
        'ask' in first && { question: first.ask.id, allow: 'always' as const };
      const result = answer ? await sendRequest(call(request, { answer }), {}, host) : first;
      if (!result || !('reply' in result)) throw new Error('no reply');
      const body = await requests({ op: 'file', id: 'r1' }, host);
      const raw = await requests({ op: 'file', id: 'r1', part: 'raw' }, host);
      return { body, raw, size: result.reply.raw.size };
    };
    const plain = await files('https://example.com/');
    expect(plain.raw).toEqual({ file: expect.any(String), size: plain.size });
    expect(plain.body).toEqual({ file: expect.any(String), size: 2 });
    const login = await files('https://example.com/login');
    expect(login.raw).toEqual({ refused: 'isCovered' });
    expect(login.body).toEqual({ file: expect.any(String), size: 2 });
  });

  it('tells and keeps each redirect as the reply it was', async () => {
    const answer = (): FakeReply => ({
      body: 'in',
      redirects: [
        { status: 301, headers: { Location: 'https://example.com/login' }, body: 'moved' },
        { headers: { Location: '/home', 'Set-Cookie': 'a=1' } },
        { headers: { Location: '/in' }, body: 'hunter2', covered: ['API_TOKEN'] },
      ],
    });
    const host = fakeRequests({ answer });
    const request = simpleRequest('http://example.com/');
    const ask = asked(await sendRequest(call(request), {}, host));
    const once = { question: ask.id, allow: 'once' } as const;
    const result = await sendRequest(call(request, { answer: once }), {}, host);
    if (!result || !('reply' in result)) throw new Error('no reply');
    const { redirects = [], ...reply } = result.reply;
    expect(reply).toMatchObject({ status: 200, address: 'https://example.com/in', size: 2 });
    expect(reply.covered).toBeUndefined();
    expect(reply.cookies).toEqual([{ value: 'a=1', address: 'https://example.com/login' }]);
    expect(redirects.map(one => [one.status, one.address, one.request.address])).toEqual([
      [301, 'http://example.com/', 'http://example.com/'],
      [302, 'https://example.com/login', 'https://example.com/login'],
      [302, 'https://example.com/home', 'https://example.com/home'],
    ]);
    const file = (redirect: number) => requests({ op: 'file', id: 'r1', part: { redirect } }, host);
    expect(await file(0)).toEqual({ file: expect.any(String), size: redirects[0].raw.size });
    expect(await file(1)).toEqual({ refused: 'isCovered' });
    expect(await file(2)).toEqual({ refused: 'isCovered' });
    expect(await file(3)).toEqual({ refused: 'notThere' });
    const part = { redirect: 0 };
    const got = await requests({ op: 'body', id: 'r1', part, offset: 0, length: 999 }, host);
    const text = 'HTTP/1.1 301 Found\r\nLocation: https://example.com/login\r\n\r\nmoved';
    expect(got).toEqual({ base64: btoa(text) });
  });

  it('is nothing where no host sends', async () => {
    const request = simpleRequest('https://example.com/');
    expect(await sendRequest(call(request), {}, {})).toBeUndefined();
  });
});

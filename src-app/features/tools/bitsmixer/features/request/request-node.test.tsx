/** The Request node: only a press of Send sends, and what the node says of it */
import '@i18n';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { newRequest, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import type { HttpReply } from '@shared/format/bitsmixer/request';
import type { RequestNode as RequestModel } from '@shared/tools/bitsmixer/projection/sheet';
import {
  fakeRequests,
  type FakeReply,
  type FakeRequests,
} from '@shared/tools/bitsmixer/requests-test-utils';
import { hexToBytes } from '@shared/utils/hex';
import type { BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { applyHistory, flushHistory, resetHistory } from '@/bitsmixer/stores/history';
import { runtime } from '@/bitsmixer/engine/runtime';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import { clearReplies, factsOf } from '@/bitsmixer/stores/replies';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { RequestNode } from './request-node';
import { holdsText, replyDetails, tookText } from './request-words';

jest.mock('@/bitsmixer/features/nodes/bm-node-frame', () => ({
  BmNodeFrame: ({ children }: { children: ReactNode }) => children,
}));
jest.mock('@/bitsmixer/features/nodes/result-strip', () => ({ ResultStrip: () => null }));
const mockAsk = jest.fn();
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: (...a: unknown[]) => mockAsk(...a) }));

let host: FakeRequests;
let answer: FakeReply;

function Shown() {
  const node = useSheetStore(s =>
    s.nodes.find((n): n is RequestModel => n.kind === 'request.http')
  );
  const props = { node } as BmNodeProps<RequestModel>;
  return node ? <RequestNode {...props} /> : null;
}

const idOf = (): string => useSheetStore.getState().nodes[0].id;
const edit = (fields: Partial<RequestFields>) =>
  act(() => useSheetStore.getState().editRequest(idOf(), fields));
const settled = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));
const press = async (name: 'Send' | 'Cancel') => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settled();
};
const said = () => screen.getByRole('status').textContent;

beforeEach(() => {
  answer = { body: '{"ok":true}', headers: { 'Content-Type': 'application/json' } };
  host = fakeRequests({ answer: () => answer });
  Object.assign(globalThis, host);
  mockAsk.mockReset().mockResolvedValue('once');
  jest.spyOn(runtime, 'whenSynced').mockResolvedValue();
  act(() => {
    clearReplies();
    useSheetStore.getState().reset();
    useSheetStore.getState().addNode({ kind: 'request.http' }, { x: 0, y: 0 });
    flushHistory();
    resetHistory();
  });
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'bmRequests');
});

describe('sending', () => {
  test('only a press of Send does it', async () => {
    const shown = render(<Shown />);
    const address = screen.getByRole('textbox', { name: 'Address' });
    fireEvent.focus(address);
    fireEvent.input(address, { target: { value: 'https://api.example.com/items' } });
    fireEvent.keyDown(address, { key: 'Enter' });
    fireEvent.blur(address);
    edit({ method: 'POST', body: { ...newRequest().body, kind: 'text', text: '{}' } });
    act(() => {
      flushHistory();
      applyHistory('undo');
      applyHistory('redo');
    });
    shown.unmount();
    render(<Shown />);
    await settled();
    expect(mockAsk).not.toHaveBeenCalled();
    expect(host.questions).toEqual([]);

    await press('Send');
    expect(host.sent).toHaveLength(1);
    expect(host.sent[0]).toMatchObject({
      method: 'POST',
      address: 'https://api.example.com/items',
    });
    expect(said()).toMatch(/^200 .*11 B · .*ms · Today/);
  });

  test('the whole reply as it came is a value of its own', async () => {
    answer = { body: 'hi', headers: { 'X-Case': 'As It Is', 'Set-Cookie': 'a=1' } };
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    await press('Send');
    const values = factsOf(idOf()).kept?.values;
    const hex = values?.raw && 'hex' in values.raw ? (values.raw.hex ?? '') : '';
    expect(new TextDecoder().decode(hexToBytes(hex))).toBe(
      'HTTP/1.1 200 OK\r\nX-Case: As It Is\r\nSet-Cookie: a=1\r\n\r\nhi'
    );
    expect(JSON.parse(values?.headers ?? '')).toEqual({
      'X-Case': 'As It Is',
      'Set-Cookie': '(covered)',
    });
    expect(JSON.parse(values?.reply ?? '')).toHaveProperty('times.connect', 0);
  });

  test('a question that is cancelled leaves all as it was', async () => {
    edit({ address: 'https://api.example.com/items' });
    // As if it came with the file
    clearOwn();
    mockAsk.mockResolvedValue(null);
    render(<Shown />);
    await press('Send');
    expect(host.sent).toEqual([]);
    expect(factsOf(idOf())).toEqual({});
    expect(said()).toBe('Not sent yetPress Send to get the reply');
  });

  test('cancelled under way, and a reply that is there stays', async () => {
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    await press('Send');
    answer = { until: new Promise(() => undefined) };
    await press('Send');
    await press('Cancel');
    expect(said()).toMatch(/^CancelledEarlier reply: .*ms · Today/);
    expect(factsOf(idOf()).kept?.reply.status).toBe(200);
  });

  test('a Request that is deleted ends what it sends, and its reply is there after an undo', async () => {
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    await press('Send');
    answer = { until: new Promise(() => undefined) };
    await press('Send');
    const id = idOf();
    flushHistory();
    act(() => useSheetStore.getState().removeNode(id));
    await settled();
    expect(factsOf(id)).toMatchObject({ error: { code: 'cancelled' }, kept: { reply: {} } });
    expect(factsOf(id).sending).toBeUndefined();
    act(() => {
      flushHistory();
      applyHistory('undo');
    });
    expect(said()).toMatch(/^CancelledEarlier reply/);
  });

  test('where no host sends, all but Send is there', async () => {
    Reflect.deleteProperty(globalThis, 'bmRequests');
    render(<Shown />);
    edit({ address: 'https://api.example.com/items' });
    await press('Send');
    expect(said()).toBe('Not sent yetOnly the desktop app can send it');
    expect(factsOf(idOf())).toEqual({});
  });

  test('a redirect that isn’t followed says why, and where it leads', async () => {
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    answer = { status: 302, reason: 'Found', stoppedAt: 'plain' };
    await press('Send');
    expect(said()).toMatch(/^302 Found · .*msNot followed: the new address isn’t encrypted$/);
  });

  test('an error after a redirect names the server it is of', async () => {
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    answer = { error: { code: 'noConnection' } };
    await press('Send');
    expect(said()).toMatch(/^The server can’t be reached/);
    answer = { error: { code: 'noConnection', server: 'https://login.example.com' } };
    await press('Send');
    expect(said()).toMatch(/^https:\/\/login\.example\.com can’t be reached/);
  });

  test('a request that changed after its reply says so, until it is as it was', async () => {
    edit({ address: 'https://api.example.com/items' });
    render(<Shown />);
    await press('Send');
    edit({ method: 'DELETE' });
    expect(said()).toMatch(/^200 OK · .*msThe request changed after this reply$/);
    edit({ method: 'GET' });
    expect(said()).toMatch(/Today/);
  });

  test('without an address Send says why it is off', async () => {
    render(<Shown />);
    await press('Send');
    expect(said()).toBe('Not sent yetType an address first');
    expect(host.questions).toEqual([]);
  });
});

describe('redirects', () => {
  const SITE = 'https://example.com';
  const moved = (to: string, more: object = {}) => ({
    status: 301,
    reason: 'Moved Permanently',
    headers: { Location: to, ...more },
  });
  const values = () => factsOf(idOf()).kept?.values;
  const sendOver = async (redirects: FakeReply['redirects'], follow = true) => {
    answer = { ...answer, redirects };
    edit({ address: 'http://example.com/a', options: { ...newRequest().options, follow } });
    render(<Shown />);
    await press('Send');
  };
  const row = () =>
    document.querySelector('[data-bm-result-port="redirects"]')?.lastElementChild?.textContent;

  test('each is a row of the note beside the status, and the reply the last', async () => {
    await sendOver([moved(`${SITE}/a`), { ...moved(`${SITE}/b`), covered: ['API_KEY'] }]);
    expect(said()).toMatch(/^200 OK2 redirects/);
    fireEvent.click(screen.getByRole('button', { name: '2 redirects' }));
    const steps = screen.getByRole('dialog', { name: 'Each step, in order' });
    const texts = [...steps.children].slice(1).map(({ textContent }) => textContent);
    expect(texts).toEqual([
      expect.stringMatching(/^301 Moved Permanently.* msNot encrypted · http:\/\/example.com\/a$/),
      // A secret came back in it, and could be in its address
      expect.stringMatching(/^301 Moved Permanently.* msCovered$/),
      expect.stringMatching(/^200 OK.* mshttps:\/\/example.com\/b$/),
    ]);
  });

  test('the record has each whole, without what is covered', async () => {
    const isSet = { 'Set-Cookie': 'sid=1' };
    await sendOver([moved(`${SITE}/a`, isSet), { ...moved(`${SITE}/b`), covered: ['API_KEY'] }]);
    const { redirects, request } = JSON.parse(values()?.reply ?? '') as Record<string, object[]>;
    expect(request).toMatchObject({ method: 'GET', address: `${SITE}/b` });
    expect(redirects[0]).toMatchObject({
      status: 301,
      reason: 'Moved Permanently',
      address: 'http://example.com/a',
      headers: { Location: `${SITE}/a` },
      request: { method: 'GET', address: 'http://example.com/a', headers: {} },
    });
    expect(Object.keys(redirects[1])).toEqual([
      ...['status', 'http', 'sentAt', 'tookMs', 'times', 'size'],
    ]);
    expect(JSON.stringify(redirects)).not.toContain('sid=1');
  });

  test('the output has a line of hex for each, as it came', async () => {
    await sendOver([moved(`${SITE}/a`), moved(`${SITE}/b`)]);
    const lines = values()?.redirects?.split('\n') ?? [];
    expect(lines.map(line => new TextDecoder().decode(hexToBytes(line)))).toEqual([
      `HTTP/1.1 301 Moved Permanently\r\nLocation: ${SITE}/a\r\n\r\n`,
      `HTTP/1.1 301 Moved Permanently\r\nLocation: ${SITE}/b\r\n\r\n`,
    ]);
    expect(values()?.covered).toEqual([]);
    expect(row()).toBe('[ 2 items ]');
  });

  test.each([
    ['cookies', { ...moved(SITE), headers: { Location: SITE, 'Set-Cookie': 'sid=1' } }],
    ['a secret', { ...moved(SITE), covered: ['API_KEY'] }],
  ])('it is covered when one of them has %s, and the others with it', async (_, one) => {
    await sendOver([moved(`${SITE}/a`), one]);
    expect(values()?.covered).toContain('redirects');
    expect(values()?.covered).not.toContain('raw');
    expect(row()).toBe('[ 2 items ] · Covered');
  });

  test('it is there while redirects are followed, or with a wire on it', async () => {
    await sendOver(undefined);
    expect(row()).toBe('[ 0 items ]');
    expect(screen.queryByRole('button', { name: /redirect/ })).toBeNull();
    edit({ options: newRequest().options });
    expect(row()).toBeUndefined();
    act(() => {
      const store = useSheetStore.getState();
      const op = { kind: 'op', op: 'list.shape.count' } as const;
      const node = store.addNode(op, { x: 500, y: 0 });
      store.connect({ node: idOf(), port: 'redirects' }, { node, port: 'in' });
    });
    expect(row()).toBe('[ 0 items ]');
  });

  test('they are not in the output when they are too large together', async () => {
    const body = 'x'.repeat(1 << 20);
    await sendOver([
      { ...moved(`${SITE}/a`), body },
      { ...moved(`${SITE}/b`), body },
    ]);
    expect(values()).toMatchObject({ redirects: undefined });
    expect(row()).toBe('Too large for this output');
  });
});

test('what goes with the address, in a few words', () => {
  const fields: RequestFields = {
    ...newRequest(),
    address: 'https://api.example.com/?a=1&b=2&c=3',
    signIn: { ...newRequest().signIn, kind: 'bearer' },
    headers: [
      { name: 'If-Match', value: '1' },
      { name: 'X-Trace', value: '1', off: true },
    ],
    body: { ...newRequest().body, kind: 'text', text: '{"é":1}' },
  };
  expect(holdsText(newRequest(), () => false)).toBe('No parameters, headers or body');
  expect(holdsText(fields, () => false)).toBe('3 parameters · Bearer · 1 header · JSON, 8 B');
  expect(holdsText(fields, port => port === 'body')).toBe(
    '3 parameters · Bearer · 1 header · Body from a wire'
  );
});

test('how long a reply took, and where that went', () => {
  expect([0.4, 1, 212.3, 999.6, 1420, 59_994, 59_996, 72_000].map(tookText)).toEqual([
    'under 1 ms',
    '1 ms',
    '212 ms',
    '1.00 s',
    '1.42 s',
    '59.99 s',
    '1 min 0 s',
    '1 min 12 s',
  ]);
  const reply = {
    sentAt: 0,
    tookMs: 300,
    times: { name: 0.3, connect: 12.2, tls: 24.5, send: 0.1, wait: 60.4, receive: 2.5 },
    address: 'https://api.example.com/items',
  } as HttpReply;
  const lines = (of: HttpReply) => replyDetails(of).split('\n').slice(1);
  const own = [
    'Looking up the name: under 1 ms',
    'Connecting: 12 ms',
    'Encryption: 25 ms',
    'Sending: under 1 ms',
    'Waiting for the first byte: 60 ms',
    'Receiving: 3 ms',
    'https://api.example.com/items',
  ];
  expect(lines(reply)).toEqual(['Answered in 300 ms', ...own]);
  // A secret that came back can be in the address
  expect(lines({ ...reply, covered: ['API_KEY'] })).toEqual([
    'Answered in 300 ms',
    ...own.slice(0, -1),
  ]);
  expect(lines({ ...reply, redirects: [reply] })).toEqual([
    'Answered in 300 ms',
    'Redirects: 200 ms',
    ...own,
  ]);
});

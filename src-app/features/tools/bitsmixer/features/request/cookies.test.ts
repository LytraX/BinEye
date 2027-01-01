/** A session's cookies from one Request to the next, and that the document never has them */
import '@i18n';
import { replyPartId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { newRequest, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import { cookieBytes } from '@shared/tools/bitsmixer/reply-cookies';
import {
  fakeRequests,
  type FakeReply,
  type FakeRequests,
} from '@shared/tools/bitsmixer/requests-test-utils';
import {
  openInStores,
  savedFromStores,
  sheetWith,
  xy,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { coveredText } from '@/bitsmixer/features/secrets/covers';
import { useEngineStore, type StripResult } from '@/bitsmixer/stores/engine-store';
import { applyHistory, flushHistory, historySnapshot } from '@/bitsmixer/stores/history';
import { runtime } from '@/bitsmixer/engine/runtime';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import { clearReplies, factsOf } from '@/bitsmixer/stores/replies';
import { clearSecrets, secretOf } from '@/bitsmixer/stores/secrets';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { keepCookies } from './keep-cookies';
import { lackText } from './request-words';
import { lackOf } from './request-wires';
import { send } from './send';

const mockAsk = jest.fn();
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: (...a: unknown[]) => mockAsk(...a) }));
interface Asked {
  fields: { text: string }[];
  note: string;
  run: (typed: { name: string }, isOn: boolean, signal: AbortSignal) => Promise<unknown>;
}
let mockAsked: Asked | undefined;
jest.mock('@features/secrets/ask-fields', () => ({
  askFields: async (config: Asked) => {
    mockAsked = config;
    await config.run({ name: config.fields[0].text }, false, new AbortController().signal);
  },
}));

const SID = '5f0c2b7ad9e84c1b';
const SITE = 'https://api.example.com';
const COOKIES = replyPartId('login', 'replyCookies');

const request = (id: string, name: string, fields: Partial<RequestFields> = {}): Fields => ({
  ...{ id, type: 'request.http', kindVersion: 0, ...xy, name },
  request: { ...newRequest(), address: `${SITE}/${id}`, ...fields },
});
const cookieWire = (from: string, to: string) => ({
  from: { node: from, port: 'replyCookies' },
  to: { node: to, port: 'cookies' },
});

let host: FakeRequests;
let answers: Record<string, FakeReply>;
const store = () => useSheetStore.getState();
const nodeOf = (id: string) => {
  const node = store().nodes.find(n => n.id === id);
  if (node?.kind !== 'request.http') throw new Error('no Request');
  return node;
};
const lackNow = (id: string) => {
  const lack = lackOf(nodeOf(id));
  return lack && lackText(nodeOf(id), lack);
};
const textOf = (id: string) =>
  new TextDecoder().decode(cookieBytes(factsOf(id).kept?.cookies ?? []));

/** As the user does it */
function type(id: string, address: string) {
  store().editRequest(id, { address: '' });
  store().editRequest(id, { address });
}
const connect = (from: string, to: string) =>
  store().connect({ node: from, port: 'replyCookies' }, { node: to, port: 'cookies' });

/** Send, and what the engine then says of its cookies */
async function press(id: string): Promise<void> {
  await send(id, window);
  const part = replyPartId(id, 'replyCookies');
  const { results, covered } = useEngineStore.getState();
  if (factsOf(id).kept)
    useEngineStore.setState({
      results: { ...results, [part]: {} as StripResult },
      covered: { ...covered, ...(textOf(id) && { [part]: { out: [part] } }) },
    });
}

function open(nodes: Fields[], edges: unknown[]) {
  const manifest = sheetWith(nodes, edges);
  openInStores(manifest);
  clearOwn();
  return manifest;
}

beforeEach(() => {
  clearReplies();
  clearSecrets();
  useEngineStore.setState({ results: {}, covered: {} });
  mockAsk.mockReset().mockResolvedValue('always');
  jest.spyOn(runtime, 'whenSynced').mockResolvedValue();
  mockAsked = undefined;
  answers = {
    '/login': { headers: { 'Set-Cookie': [`sid=${SID}; Path=/; HttpOnly`, 'theme=dark'] } },
  };
  host = fakeRequests({
    answer: ({ address }) => answers[new URL(address).pathname] ?? {},
    nodeValue: id => {
      const to = id.split('~')[0];
      const from = store().edges.find(e => e.to.node === to)?.from.node ?? '';
      return { value: textOf(from), madeWith: [replyPartId(from, 'replyCookies')] };
    },
  });
  Object.assign(globalThis, host);
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'bmRequests');
});

describe('a session', () => {
  it('goes from one to the next, with what each reply changes', async () => {
    open([request('login', 'Login'), request('me', 'Me'), request('end', 'End')], []);
    connect('login', 'me');
    connect('me', 'end');
    for (const id of ['login', 'me']) type(id, `${SITE}/${id}`);
    answers['/me'] = { headers: { 'Set-Cookie': ['lang=en', 'theme=; Max-Age=0'] } };

    expect(lackNow('me')).toBe('Send Login first, for its cookies');
    await press('login');
    expect(textOf('login')).toBe(`sid=${SID}; theme=dark`);
    expect(lackNow('me')).toBeNull();
    await press('me');
    expect(textOf('me')).toBe(`sid=${SID}; lang=en`);
    expect(host.sent[1].headers).toContainEqual({
      name: 'Cookie',
      value: [{ secrets: ['Cookies of Login'] }],
    });
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it('asks once before it goes to another server', async () => {
    open([request('login', 'Login'), request('me', 'Me')], []);
    connect('login', 'me');
    type('login', `${SITE}/login`);
    type('me', 'https://elsewhere.example/me');
    await press('login');
    await press('me');
    await press('me');
    expect(mockAsk).toHaveBeenCalledTimes(1);
    expect(mockAsk.mock.calls[0][0]).toMatchObject({
      title: 'Send to elsewhere.example?',
      content:
        'GET https://elsewhere.example/me\nIt sends the cookies of Login in the header Cookie.',
    });
  });

  it('is nowhere in the document, and gone when it is opened again', async () => {
    const manifest = open(
      [request('login', 'Login'), request('me', 'Me')],
      [cookieWire('login', 'me')]
    );
    await press('login');
    await press('me');
    const kept = JSON.stringify([savedFromStores(manifest), historySnapshot()]);
    expect(kept).toContain('"login"');
    expect(kept).not.toContain(SID);
    clearReplies();
    useEngineStore.setState({ results: {}, covered: {} });
    expect(lackNow('me')).toBe('Send Login first, for its cookies');
  });
});

describe('a reply that the cookies came back in', () => {
  it.each([
    [[], 'Cookies of Login'],
    [['API_KEY'], 'API_KEY'],
  ])('is covered whole, also when the host names none: %j', async (covered, name) => {
    open([request('login', 'Login')], []);
    answers['/login'] = { body: '{}', headers: { 'X-A': 'b' }, covered };
    await press('login');
    expect(factsOf('login').kept?.values.covered).toEqual([
      'body',
      'headers',
      'reply',
      'cookies',
      'raw',
    ]);
    expect(coveredText(['login'])).toBe(`Covered: made with ${name}`);
  });

  it('is open without that, but for the cookies and all of it as it came', async () => {
    open([request('login', 'Login')], []);
    await press('login');
    expect(factsOf('login').kept?.values.covered).toEqual(['cookies', 'raw']);
    expect(coveredText([COOKIES])).toBe('Covered: made with Cookies of Login');
  });
});

it.each([
  [{ headers: { 'Set-Cookie': `sid=${SID}` } }, 'Cookies of Login'],
  [{ covered: ['API_KEY'] }, 'API_KEY'],
  [{ covered: [] }, 'Cookies of Login'],
])('the redirects say what they are covered for: %j', async (one, name) => {
  open([request('login', 'Login')], []);
  answers['/login'] = { redirects: [{ ...one, status: 302 }] };
  await press('login');
  const id = `${replyPartId('login', 'redirects')}~text`;
  expect(coveredText([id])).toBe(`Covered: made with ${name}`);
});

it('kept as a secret they are a Secret’s value, and what they were wired to has it', async () => {
  const edges = [cookieWire('login', 'me'), cookieWire('login', 'end')];
  open([request('login', 'Login'), request('me', 'Me'), request('end', 'End')], edges);
  flushHistory();
  await press('login');
  await keepCookies(nodeOf('login'));
  expect(mockAsked?.note).toContain('A later login doesn’t change it.');
  const secret = store().nodes.find(n => n.kind === 'secret');
  expect(secret).toMatchObject({ name: 'LOGIN_COOKIES', form: 'text' });
  expect(secretOf('LOGIN_COOKIES')).toBe(`sid=${SID}; theme=dark`);
  const into = () =>
    store()
      .edges.filter(({ to }) => to.port === 'cookies')
      .map(({ from, to }) => [from.node, from.port, to.node]);
  expect(into()).toEqual([
    [secret?.id, 'out', 'me'],
    [secret?.id, 'out', 'end'],
  ]);
  applyHistory('undo');
  expect(into().map(([from]) => from)).toEqual(['login', 'login']);
  expect(store().nodes.some(n => n.kind === 'secret')).toBe(false);
});

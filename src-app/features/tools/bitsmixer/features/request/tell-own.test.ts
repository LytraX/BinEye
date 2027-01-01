/** What is the user's own never asks; what came with a file, a paste or an agent asks once */
import '@i18n';
import { newRequest, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import { builtRequest } from '@shared/tools/bitsmixer/projection/request-build';
import { requestTextId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import {
  sendRequest,
  type RequestAnswer,
  type RequestQuestion,
} from '@shared/tools/bitsmixer/requests';
import { fakeRequests, type FakeRequests } from '@shared/tools/bitsmixer/requests-test-utils';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { putAgentContent } from '@/bitsmixer/features/document/agent-content';
import {
  openInStores,
  savedFromStores,
  sheetWith,
  wire,
  xy,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { addCopies } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-nodes';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { tellOwn } from './tell-own';

jest.mock('./trial-host', () => ({ trialHost: () => globalThis }));

const SITE = 'https://api.example.com/items';
const KEY = { name: 'X-API-Key', value: '{{API_KEY}}' };

const request = (fields: Partial<RequestFields> = {}, id = 'req'): Fields => ({
  ...{ id, type: 'request.http', kindVersion: 0, ...xy },
  request: { ...newRequest(), ...fields },
});
const secret = (name = 'API_KEY', id = 'key'): Fields => ({
  ...{ id, type: 'secret', ...xy },
  ...{ name, form: 'text' },
});

/** What the values are: of the Secrets' slots, and the plain ones */
const values: Record<string, string> = {};
let host: FakeRequests;

const store = () => useSheetStore.getState();
const edit = (fields: Partial<RequestFields>) => store().editRequest('req', fields);
const connect = (node: string, port: string) =>
  store().connect({ node, port: 'out' }, { node: 'req', port });

/** Send, answered so; the question it came with, or null */
async function send(answer?: RequestAnswer, id = 'req'): Promise<RequestQuestion | null> {
  const { nodes, edges } = store();
  const node = nodes.find(n => n.id === id);
  if (node?.kind !== 'request.http') throw new Error('no Request');
  await tellOwn();
  const isWired = (port: string) => edges.some(({ to }) => to.node === id && to.port === port);
  const call = {
    ...{ id: 'call', doc: '', docPath: '', files: [] },
    request: builtRequest(node, { has: isWired, isWired, body: null, rows: {} }),
    secrets: Object.fromEntries(nodes.flatMap(n => (n.kind === 'secret' ? [[n.id, n.name]] : []))),
  };
  const first = await sendRequest(call);
  if (!first || !('ask' in first)) {
    expect(first).toHaveProperty('reply');
    return null;
  }
  const allow = answer && { question: first.ask.id, allow: answer };
  if (allow) expect(await sendRequest({ ...call, answer: allow })).toHaveProperty('reply');
  return first.ask;
}

function open(nodes: Fields[], edges: unknown[] = []): ManifestDoc {
  const manifest = sheetWith(nodes, edges);
  openInStores(manifest);
  clearOwn();
  return manifest;
}

beforeEach(() => {
  for (const name of Object.keys(values)) delete values[name];
  host = fakeRequests({
    nodeValue: (node, port) => {
      const edge = store().edges.find(
        ({ to }) => node === requestTextId(to.node, to.port) && port === 'out'
      );
      const from = store().nodes.find(n => n.id === edge?.from.node);
      if (from?.kind === 'secret') return { value: 's3cret', madeWith: [from.id] };
      return edge && { value: values[edge.from.node] };
    },
  });
  Object.assign(globalThis, host);
});
afterEach(() => {
  Reflect.deleteProperty(globalThis, 'bmRequests');
});

describe('the user’s own never asks', () => {
  it.each([
    SITE,
    'http://localhost:8080/items',
    'http://192.168.1.7/items',
    'http://api.example.com/',
  ])('an address they typed: %s', async address => {
    open([request()]);
    edit({ address });
    expect(await send()).toBeNull();
  });

  it('a secret that they put in a header and in the body', async () => {
    open([request(), secret()]);
    edit({ address: SITE, method: 'POST', headers: [KEY] });
    connect('key', 'slot:API_KEY');
    expect(await send()).toBeNull();
    edit({ headers: [], body: { ...newRequest().body, kind: 'text', text: '{{API_KEY}}' } });
    connect('key', 'slot:API_KEY');
    expect(await send()).toBeNull();
    edit({ address: `${SITE}/7` });
    expect(await send()).toBeNull();
  });

  it('the week after either, from what was told with the Save', async () => {
    const manifest = open([request()]);
    edit({ address: SITE });
    await tellOwn();
    const file = savedFromStores(manifest);
    openInStores(file);
    clearOwn();
    expect(await send()).toBeNull();
  });

  it('a secret that they put into a request to a server that is allowed already', async () => {
    open([request({ address: SITE }), secret()]);
    edit({ headers: [KEY] });
    connect('key', 'slot:API_KEY');
    expect((await send('once'))?.secrets).toHaveLength(1);
    edit({ headers: [] });
    expect(await send('always')).not.toBeNull();
    edit({ headers: [KEY] });
    connect('key', 'slot:API_KEY');
    expect(await send()).toBeNull();
  });

  it('a server from a value they wired, when it’s public and no secret goes along', async () => {
    open([request(), secret()]);
    connect('hex', 'address');
    values.hex = SITE;
    expect(await send()).toBeNull();
    values.hex = 'https://other.example.net/';
    expect(await send()).toBeNull();
    values.hex = 'http://192.168.1.7/';
    expect((await send('once'))?.asks.near?.place).toBe('network');
    edit({ headers: [KEY] });
    connect('key', 'slot:API_KEY');
    values.hex = SITE;
    expect((await send('always'))?.secrets).toHaveLength(1);
    expect(await send()).toBeNull();
    values.hex = 'https://other.example.net/';
    expect(await send('once')).not.toBeNull();
  });
});

describe('what came with the file asks once', () => {
  const wired = [wire('key', 'req', 'slot:API_KEY')];

  it('a server and a secret’s place', async () => {
    open([request({ address: SITE, headers: [KEY] }), secret()], wired);
    const question = await send('always');
    expect(question?.target.host).toBe('api.example.com');
    expect(question?.asks.secrets).toEqual([
      { secret: 'API_KEY', place: { in: 'header', name: 'X-API-Key' } },
    ]);
    expect(await send()).toBeNull();
  });

  it('the secret’s place also when they type another server, and then back', async () => {
    open([request({ address: SITE, headers: [KEY] }), secret()], wired);
    edit({ address: '' });
    edit({ address: 'https://mine.example.net/' });
    expect((await send())?.asks).toEqual({ secrets: [expect.anything()] });
    edit({ address: SITE });
    expect((await send())?.asks).toEqual({ secrets: [expect.anything()] });
  });

  it('a path or a method they change leaves the server the file’s', async () => {
    open([request({ address: SITE })]);
    edit({ address: `${SITE}?page=2`, method: 'DELETE' });
    expect((await send())?.asks).toEqual({ isNewHost: true });
  });

  it('a server from a value, also a public one without a secret, and each new one', async () => {
    open([request()], [wire('hex', 'req', 'address')]);
    values.hex = SITE;
    expect(await send('always')).not.toBeNull();
    expect(await send()).toBeNull();
    values.hex = 'https://other.example.net/';
    expect(await send()).not.toBeNull();
  });

  it('what is pasted from another document', async () => {
    open([request()]);
    edit({ address: SITE });
    const other = sheetWith([request({ address: 'https://theirs.example.net/' }, 'theirs')]);
    await addCopies({ document: other, isHere: false }, 'paste', {});
    const pasted = store().nodes.find(n => n.kind === 'request.http' && n.id !== 'req');
    expect(pasted).toMatchObject({ address: 'https://theirs.example.net/' });
    expect(await send(undefined, pasted?.id)).not.toBeNull();
    expect(await send()).toBeNull();
  });
});

describe('a change that isn’t typed', () => {
  const byAgent = (nodes: Fields[], edges: unknown[] = []) => {
    const text = JSON.stringify(sheetWith(nodes, edges));
    const document = { runtimeOf: () => ({}) as never, forget: () => undefined };
    expect(typeof putAgentContent(text, 'Agent', document)).toBe('number');
  };

  it('an agent’s server asks, and its secret where the user has none', async () => {
    open([request(), secret()]);
    edit({ address: SITE });
    byAgent([request({ address: 'https://theirs.example.net/' }), secret()]);
    expect((await send())?.asks).toEqual({ isNewHost: true });
    byAgent(
      [request({ address: SITE, headers: [KEY] }), secret()],
      [wire('key', 'req', 'slot:API_KEY')]
    );
    expect((await send())?.asks).toEqual({ secrets: [expect.anything()] });
  });

  it('a secret that the user placed for one server isn’t theirs at another that they typed once', async () => {
    open([request(), secret()]);
    edit({ address: 'https://old.example.net/' });
    edit({ address: SITE, headers: [KEY] });
    connect('key', 'slot:API_KEY');
    expect(await send()).toBeNull();
    byAgent(
      [request({ address: 'https://old.example.net/', headers: [KEY] }), secret()],
      [wire('key', 'req', 'slot:API_KEY')]
    );
    expect((await send())?.asks.secrets).toHaveLength(1);
  });

  it('an undo brings the file’s back as the file’s, and a redo the user’s as theirs', async () => {
    open([request({ address: SITE })]);
    edit({ address: 'https://mine.example.net/' });
    flushHistory();
    applyHistory('undo');
    expect(await send()).not.toBeNull();
    applyHistory('redo');
    expect(await send()).toBeNull();
  });
});

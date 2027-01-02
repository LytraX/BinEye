/**
 * Requests that take the document's variables, as Send sends them: with their texts, and never
 * without the question for a server that the user didn't type. What came with the file or from an
 * agent stays the file's, also when the user picks it
 */
import '@i18n';
import type { ManifestDoc } from '@shared/format/bitsmixer/schema';
import { newRequest, type RequestFields } from '@shared/tools/bitsmixer/projection/request';
import { sheetSecrets } from '@shared/tools/bitsmixer/projection/secret';
import {
  fakeRequests,
  type FakeRequests,
  type FakeValue,
} from '@shared/tools/bitsmixer/requests-test-utils';
import { runtime } from '@/bitsmixer/engine/runtime';
import { putAgentContent } from '@/bitsmixer/features/document/agent-content';
import {
  openInStores,
  savedFromStores,
  sheetWith,
  xy,
  type Fields,
} from '@/bitsmixer/features/document/newer-parts-test-utils';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { applyHistory, flushHistory } from '@/bitsmixer/stores/history';
import { clearOwn } from '@/bitsmixer/stores/own-requests';
import { clearReplies, factsOf } from '@/bitsmixer/stores/replies';
import { secretNamesInUse, setSecret } from '@/bitsmixer/stores/secrets';
import { currentSheet, useSheetStore } from '@/bitsmixer/stores/sheet-store';
import * as variables from '@/bitsmixer/stores/variables';
import { isSameRequest, requestKey, send } from './send';
import { forgetAllowed, tellOwn } from './tell-own';

let mockAnswer: 'once' | 'always' | null = null;
const mockRead = jest.fn<Promise<Uint8Array>, [string]>();
jest.mock('@shared/ui/dialog-system/ask', () => ({ ask: () => Promise.resolve(mockAnswer) }));
jest.mock('./read-output', () => ({ readOutput: (node: string) => mockRead(node) }));

const SERVERS = {
  ...{ id: 'servers', name: 'Servers', picked: 'local' },
  variables: [
    { id: 'v-proto', name: 'proto' },
    { id: 'v-root', name: 'root' },
  ],
  environments: [
    { id: 'local', name: 'Local', values: { 'v-proto': 'https', 'v-root': 'one.example.com' } },
    { id: 'prod', name: 'Production', values: { 'v-proto': 'https', 'v-root': 'two.example.com' } },
  ],
};
const ROOT = { group: 'servers', variable: 'v-root' };
const ADDRESS = '{{proto}}://{{root}}/items';

const request = (fields: Partial<RequestFields> = {}): Fields => ({
  ...{ id: 'req', type: 'request.http', kindVersion: 1, ...xy },
  request: { ...newRequest(), ...fields },
});

let host: FakeRequests;
const store = () => useSheetStore.getState();
const edit = (fields: Partial<RequestFields>) => store().editRequest('req', fields);
const node = () => {
  const found = store().nodes.find(({ id }) => id === 'req');
  if (found?.kind !== 'request.http') throw new Error('no Request');
  return found;
};

function open(nodes: Fields[], edges: unknown[] = [], group: unknown = SERVERS): ManifestDoc {
  const own = { version: 1, groups: group ? [group] : [] };
  const manifest = { ...sheetWith(nodes, edges), variables: own } as ManifestDoc;
  openInStores(manifest);
  clearOwn();
  return manifest;
}

/** The address of what was sent without a question, or the question's with what it asks for */
async function pressed(answer: typeof mockAnswer = null) {
  const [asked, sent] = [host.questions.length, host.sent.length];
  mockAnswer = answer;
  await send('req', window);
  expect(factsOf('req').error).toBeUndefined();
  const question = host.questions.at(asked);
  if (question) return { asks: question.address };
  return { sent: host.sent.at(sent)?.address };
}

beforeEach(() => {
  jest.spyOn(runtime, 'whenSynced').mockResolvedValue();
  clearReplies();
  mockRead.mockReset();
  mockRead.mockRejectedValue(new Error('nothing to read'));
  host = fakeRequests();
  Object.assign(globalThis, host);
});
afterEach(() => void Reflect.deleteProperty(globalThis, 'bmRequests'));

const ONE = 'https://one.example.com/items';
const TWO = 'https://two.example.com/items';

describe('the user’s own variables', () => {
  function made() {
    open([request()], [], null);
    const group = variables.addGroup('Servers', 'Local');
    if (!('id' in group)) throw new Error(group.refused);
    const [{ environments }] = variables.variablesNow().groups;
    const add = (name: string, text: string) => {
      const variable = variables.addVariable(group.id, name);
      if (!('id' in variable)) throw new Error(variable.refused);
      const at = { group: group.id, variable: variable.id, environment: environments[0].id };
      variables.setValue(at, text);
      return at;
    };
    return { add, group: group.id };
  }

  it('are sent without a question, whichever was typed first', async () => {
    const { add } = made();
    add('proto', 'https');
    edit({ address: ADDRESS });
    const root = add('root', 'one.example.com');
    expect(await pressed()).toEqual({ sent: ONE });
    variables.setValue(root, 'two.example.com');
    expect(await pressed()).toEqual({ sent: TWO });
  });

  it('are theirs in each environment, and after the document is opened again', async () => {
    const { add, group } = made();
    add('proto', 'https');
    const root = add('root', 'one.example.com');
    edit({ address: ADDRESS });
    const copy = variables.copyEnvironment(root, 'Production');
    if (!('id' in copy)) throw new Error(copy.refused);
    variables.setValue({ ...root, environment: copy.id }, 'two.example.com');
    await tellOwn();
    openInStores(savedFromStores(sheetWith([])));
    clearOwn();
    expect(await pressed()).toEqual({ sent: ONE });
    variables.pickEnvironment({ group, environment: copy.id });
    expect(await pressed()).toEqual({ sent: TWO });
  });

  it('ask again once the user took the server back', async () => {
    const { add } = made();
    add('proto', 'https');
    add('root', 'one.example.com');
    edit({ address: ADDRESS });
    expect(await pressed()).toEqual({ sent: ONE });
    await forgetAllowed({ scheme: 'https', host: 'one.example.com', port: 443 });
    expect(await pressed()).toEqual({ asks: ONE });
  });
});

describe('the file’s variables', () => {
  it('ask, and each other server that the user only picks', async () => {
    open([request({ address: ADDRESS })]);
    expect(await pressed('always')).toEqual({ asks: ONE });
    expect(await pressed()).toEqual({ sent: ONE });
    variables.pickEnvironment({ group: 'servers', environment: 'prod' });
    expect(await pressed()).toEqual({ asks: TWO });
  });

  it('ask in an address that the user typed', async () => {
    open([request()]);
    edit({ address: ADDRESS });
    expect(await pressed()).toEqual({ asks: ONE });
    edit({ address: 'https://{{root}}/items' });
    expect(await pressed()).toEqual({ asks: ONE });
  });

  it('ask while one of them is the file’s, and not once the user typed the server’s', async () => {
    open([request({ address: 'https://{{proto}}.{{root}}/items' })]);
    edit({ address: '' });
    edit({ address: 'https://{{proto}}.{{root}}/items' });
    variables.setValue({ ...ROOT, environment: 'local' }, 'mine.example.com');
    expect(await pressed()).toEqual({ asks: 'https://https.mine.example.com/items' });
    variables.setValue({ ...ROOT, variable: 'v-proto', environment: 'local' }, 'api');
    expect(await pressed()).toEqual({ sent: 'https://api.mine.example.com/items' });
  });

  it('ask again after an undo of what the user typed', async () => {
    open([request()]);
    edit({ address: 'https://{{root}}/items' });
    flushHistory();
    variables.setValue({ ...ROOT, environment: 'local' }, 'mine.example.com');
    flushHistory();
    expect(await pressed()).toEqual({ sent: 'https://mine.example.com/items' });
    applyHistory('undo');
    expect(await pressed()).toEqual({ asks: ONE });
    applyHistory('redo');
    expect(await pressed()).toEqual({ sent: 'https://mine.example.com/items' });
  });

  it('ask when an environment is copied or renamed, or a variable is renamed or moved', async () => {
    open([request({ address: ADDRESS })]);
    const at = { ...ROOT, environment: 'prod' };
    const copy = variables.copyEnvironment(at, 'Mine');
    if (!('id' in copy)) throw new Error(copy.refused);
    variables.pickEnvironment({ group: 'servers', environment: copy.id });
    variables.renameVariable(at, 'host');
    variables.moveVariable(at, 0);
    variables.renameEnvironment({ group: 'servers', environment: copy.id }, 'Mine too');
    expect(await pressed()).toEqual({ asks: TWO });
  });

  it('ask behind an op too, by the server they make, whatever values were allowed', async () => {
    const template: Fields = {
      ...{ id: 't', type: 'op', ...xy, op: 'text.template.fill', opVersion: 1 },
      params: { template: 'https://{{root}}/items', syntax: 'mustache', slots: '[]' },
    };
    open([request({ address: '' }), template], []);
    store().connect({ node: 't', port: 'out' }, { node: 'req', port: 'address' });
    mockRead.mockImplementation(() => Promise.resolve(new TextEncoder().encode(ONE)));
    useEngineStore.setState({ results: { t: { size: ONE.length } as never } });
    host.fromValues.add(' ');
    expect(await pressed('once')).toEqual({ asks: ONE });
    mockRead.mockImplementation(() => Promise.resolve(new TextEncoder().encode(TWO)));
    variables.pickEnvironment({ group: 'servers', environment: 'prod' });
    expect(await pressed()).toEqual({ asks: TWO });
  });

  it('ask when an agent wrote the text, in a group of the user’s own too', async () => {
    const manifest = open([request()]);
    edit({ address: 'https://{{root}}/items' });
    variables.setValue({ ...ROOT, environment: 'local' }, 'mine.example.com');
    expect(await pressed()).toEqual({ sent: 'https://mine.example.com/items' });
    const content = JSON.stringify(savedFromStores(manifest));
    const document = { runtimeOf: () => null as never, forget: () => undefined };
    const written = content.replace('mine.example.com', 'theirs.example.net');
    expect(typeof putAgentContent(written, 'Agent', document)).toBe('number');
    expect(await pressed()).toEqual({ asks: 'https://theirs.example.net/items' });
  });

  it('ask for the file’s secret at a server that the user typed', async () => {
    const key = { ...{ id: 'key', type: 'secret', ...xy }, name: 'KEY', form: 'text' };
    const headers = [{ name: 'X-Key', value: '{{KEY}}' }];
    host = fakeRequests({ nodeValue: () => ({ value: 's3cret', madeWith: ['key'] }) });
    Object.assign(globalThis, host);
    const wired = { from: { node: 'key', port: 'out' }, to: { node: 'req', port: 'slot:KEY' } };
    open([request({ address: 'https://{{root}}/items', headers }), key], [wired]);
    const covered = { key: { out: ['key'] } };
    useEngineStore.setState({ results: { key: { size: 6 } as never }, covered });
    variables.setValue({ ...ROOT, environment: 'local' }, 'mine.example.com');
    expect(await pressed()).toEqual({ asks: 'https://mine.example.com/items' });
    expect(host.questions[0].asks.secrets).toHaveLength(1);
  });
});

/** Each environment of the file with a server and a secret's name of its own */
const KEYS = {
  ...{ id: 'servers', name: 'Servers', picked: 'local' },
  variables: [
    { id: 'v-root', name: 'root' },
    { id: 'v-token', name: 'token' },
  ],
  environments: [
    {
      ...{ id: 'local', name: 'Local' },
      values: { 'v-root': 'one.example.com', 'v-token': { secret: 'LOCAL_TOKEN' } },
    },
    {
      ...{ id: 'prod', name: 'Production' },
      values: { 'v-root': 'two.example.com', 'v-token': { secret: 'PROD_TOKEN' } },
    },
  ],
};
const TOKEN = { group: 'servers', variable: 'v-token' };
const WITH_TOKEN = {
  address: 'https://{{root}}/items',
  headers: [{ name: 'X-Key', value: '{{token}}' }],
};

describe('a secret that an environment names', () => {
  const pick = (environment: string) =>
    variables.pickEnvironment({ group: 'servers', environment });
  const document = { runtimeOf: () => null as never, forget: () => undefined };
  const byAgent = (manifest: ManifestDoc, was: string, text: string) => {
    const content = JSON.stringify(savedFromStores(manifest));
    expect(content).toContain(was);
    expect(typeof putAgentContent(content.replace(was, text), 'Agent', document)).toBe('number');
  };
  /** What the question names, by the name alone */
  const asked = () => host.questions.at(-1)?.asks.secrets?.map(({ secret }) => secret);

  /** Each secret has a value: what has none isn't sent at all */
  const given = (answer: typeof mockAnswer = null) => {
    for (const name of secretNamesInUse()) setSecret(name, `value of ${name}`);
    const ids = [...sheetSecrets(currentSheet()).keys()];
    useEngineStore.setState({
      covered: Object.fromEntries(ids.map(id => [id, { out: [id] }])),
    });
    return pressed(answer);
  };

  beforeEach(() => {
    // What the engine says: the value is made with what the sheet has as the secret now
    const nodeValue = (): FakeValue => ({
      value: 's3cret',
      madeWith: [...sheetSecrets(currentSheet()).keys()],
    });
    host = fakeRequests({ nodeValue });
    Object.assign(globalThis, host);
  });
  const typeAll = (environment: string, root: string, secret: string) => {
    variables.setValue({ ...ROOT, environment }, root);
    variables.nameSecret({ ...TOKEN, environment }, secret);
  };

  it('asks for the file’s with the file’s server, whichever environment is picked', async () => {
    open([request(WITH_TOKEN)], [], KEYS);
    expect(await given('always')).toEqual({ asks: ONE });
    expect(asked()).toEqual(['LOCAL_TOKEN']);
    expect(await given()).toEqual({ sent: ONE });
    pick('prod');
    expect(await given()).toEqual({ asks: TWO });
    expect(asked()).toEqual(['PROD_TOKEN']);
  });

  it('asks at a server that the user typed, and not once they named the secret too', async () => {
    open([request()], [], KEYS);
    edit(WITH_TOKEN);
    variables.setValue({ ...ROOT, environment: 'local' }, 'mine.example.com');
    expect(await given()).toEqual({ asks: 'https://mine.example.com/items' });
    expect(asked()).toEqual(['LOCAL_TOKEN']);
    variables.nameSecret({ ...TOKEN, environment: 'local' }, 'MINE');
    expect(await given()).toEqual({ sent: 'https://mine.example.com/items' });
  });

  it('asks where the user’s own secret goes to the file’s server', async () => {
    open([request(WITH_TOKEN)], [], KEYS);
    variables.nameSecret({ ...TOKEN, environment: 'local' }, 'MINE');
    expect(await given()).toEqual({ asks: ONE });
    expect(asked()).toEqual(['MINE']);
    edit({ address: 'https://one.example.com/mine', headers: [] });
    edit({ headers: WITH_TOKEN.headers });
    expect(await given()).toEqual({ sent: 'https://one.example.com/mine' });
  });

  it('goes without a question where the user made all of it, in each environment', async () => {
    open([request()], [], KEYS);
    edit(WITH_TOKEN);
    typeAll('local', 'mine.example.com', 'MINE');
    typeAll('prod', 'other.example.com', 'OTHER');
    expect(await given()).toEqual({ sent: 'https://mine.example.com/items' });
    pick('prod');
    expect(await given()).toEqual({ sent: 'https://other.example.com/items' });
    const copy = variables.copyEnvironment({ group: 'servers', environment: 'prod' }, 'Mine');
    if (!('id' in copy)) throw new Error(copy.refused);
    pick(copy.id);
    expect(await given()).toEqual({ sent: 'https://other.example.com/items' });
  });

  it('asks when an agent changed nothing but the secret’s name', async () => {
    const manifest = open([request()], [], KEYS);
    edit(WITH_TOKEN);
    typeAll('local', 'mine.example.com', 'MINE');
    typeAll('prod', 'other.example.com', 'OTHER');
    byAgent(manifest, '"MINE"', '"OTHER"');
    expect(await given()).toEqual({ asks: 'https://mine.example.com/items' });
    expect(asked()).toEqual(['OTHER']);
  });

  it('asks when an agent put the server of one environment beside another’s secret', async () => {
    const manifest = open([request()], [], KEYS);
    edit(WITH_TOKEN);
    typeAll('local', 'mine.example.com', 'MINE');
    typeAll('prod', 'other.example.com', 'OTHER');
    byAgent(manifest, '"other.example.com"', '"mine.example.com"');
    pick('prod');
    expect(await given()).toEqual({ asks: 'https://mine.example.com/items' });
  });

  it('asks when a node is fixed to the secret of another environment by an agent alone', async () => {
    const fixed = (environment: string): Fields => ({
      ...{ id: 'vars', type: 'variables', kindVersion: 1, ...xy, group: 'servers', environment },
    });
    const wired = { from: { node: 'vars', port: 'v-token' }, to: { node: 'req', port: 'slot:t' } };
    const manifest = open([request(), fixed('local')], [], KEYS);
    edit({ address: WITH_TOKEN.address, headers: [{ name: 'X-Key', value: '{{t}}' }] });
    store().connect(wired.from, wired.to);
    typeAll('local', 'mine.example.com', 'MINE');
    typeAll('prod', 'other.example.com', 'OTHER');
    expect(await given()).toEqual({ sent: 'https://mine.example.com/items' });
    byAgent(manifest, '"environment":"local"', '"environment":"prod"');
    expect(await given()).toEqual({ asks: 'https://mine.example.com/items' });
    expect(asked()).toEqual(['OTHER']);
    pick('prod');
    pick('local');
    expect(await given()).toEqual({ asks: 'https://mine.example.com/items' });
    variables.fixNode('vars', null);
    variables.fixNode('vars', 'prod');
    expect(await given()).toEqual({ sent: 'https://mine.example.com/items' });
  });

  it('asks where the user picks another environment for the file’s server alone', async () => {
    const split = [
      { ...KEYS, variables: [KEYS.variables[0]] },
      { ...KEYS, id: 'keys', name: 'Keys', variables: [KEYS.variables[1]] },
    ];
    const own = { version: 1, groups: split };
    openInStores({ ...sheetWith([request(WITH_TOKEN)], []), variables: own } as ManifestDoc);
    clearOwn();
    expect(await given('always')).toEqual({ asks: ONE });
    variables.pickEnvironment({ group: 'keys', environment: 'prod' });
    expect(await given()).toEqual({ asks: ONE });
    expect(asked()).toEqual(['PROD_TOKEN']);
  });

  it('a reply is the secret’s by its name, and stays the same with another value', () => {
    open([request(WITH_TOKEN)], [], KEYS);
    const was = requestKey(node(), currentSheet());
    const isSame = () => isSameRequest(was, node(), currentSheet());
    setSecret('LOCAL_TOKEN', 'one');
    expect(isSame()).toBe(true);
    expect(was).not.toContain('one"');
    variables.nameSecret({ ...TOKEN, environment: 'prod' }, 'MINE');
    expect(isSame()).toBe(true);
    variables.nameSecret({ ...TOKEN, environment: 'local' }, 'MINE');
    expect(isSame()).toBe(false);
  });
});

describe('what a reply is a reply to', () => {
  const key = () => requestKey(node(), currentSheet());
  const isSame = (was: string) => isSameRequest(was, node(), currentSheet());

  it('changes with a variable that it was sent with, and comes back with it', () => {
    open([request({ address: 'https://{{root}}/items' })]);
    const was = key();
    variables.pickEnvironment({ group: 'servers', environment: 'prod' });
    expect(isSame(was)).toBe(false);
    variables.pickEnvironment({ group: 'servers', environment: 'local' });
    expect(isSame(was)).toBe(true);
    variables.setValue({ ...ROOT, environment: 'local' }, 'three.example.com');
    expect(isSame(was)).toBe(false);
  });

  it('is the same after a change that sends nothing else', () => {
    open([request({ address: 'https://{{root}}/items' })]);
    const was = key();
    variables.setValue({ ...ROOT, variable: 'v-proto', environment: 'local' }, 'http');
    variables.setValue({ ...ROOT, environment: 'prod' }, 'three.example.com');
    variables.renameVariable(ROOT, 'host');
    expect(node().address).toBe('https://{{host}}/items');
    expect(isSame(was)).toBe(true);
  });

  it('is sent by nothing but Send', async () => {
    open([request({ address: ADDRESS })]);
    variables.pickEnvironment({ group: 'servers', environment: 'prod' });
    variables.setValue({ ...ROOT, environment: 'prod' }, 'three.example.com');
    await new Promise(done => setTimeout(done));
    expect([host.sent, host.questions]).toEqual([[], []]);
  });
});

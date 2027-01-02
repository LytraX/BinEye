import { opSpecs } from 'virtual:bitsmixer-ops';
import { bytesToHex } from '../../../utils/hex';
import { createManifest, parseManifest, serializeManifest } from '../../../format/bitsmixer';
import { variablesOf } from '../../../format/bitsmixer/variables';
import { sheetFromDoc, sheetToDoc } from '../edit/manifest-glue';
import { graphProjection } from './graph';
import {
  madeWithSecrets,
  newSecretName,
  secretBytes,
  secretInput,
  secretNameFrom,
  secretNamesIn,
  sheetSecrets,
} from './secret';
import type { BmEdge, BmUiNode } from './sheet';

const read = (...args: Parameters<typeof secretBytes>) => {
  const bytes = secretBytes(...args);
  return bytes && bytesToHex(bytes);
};

describe('the value typed into a Secret', () => {
  it('is its text, or the bytes its digits write', () => {
    expect(read('text', 'pä 1')).toBe('70c3a42031');
    expect(read('hex', '0a FF')).toBe('0aff');
    expect(read('base64', '+/8=')).toBe('fbff');
  });

  it('reads Base64 as keys are handed out: for addresses, without padding, in lines', () => {
    expect(read('base64', '-_8')).toBe('fbff');
    expect(read('base64', 'aGVs\nbG8=\n')).toBe('68656c6c6f');
  });

  it('is none where the form can’t read it, or where it is empty', () => {
    expect(read('hex', 'abc')).toBeNull();
    expect(read('hex', 'secret')).toBeNull();
    expect(read('base64', 'a')).toBeNull();
    expect(read('base64', 'a*bc')).toBeNull();
    for (const form of ['text', 'hex', 'base64'] as const) expect(read(form, '')).toBeNull();
  });

  it('goes to the engine marked, as hex; without a value its name goes', () => {
    const key = { name: 'API_KEY', form: 'text' } as const;
    expect(secretInput(key, 'ab"')).toEqual({
      type: 'input',
      secret: true,
      value: { hex: '616222', valueType: 'text' },
    });
    const missing = { missing: 'API_KEY', valueType: 'text' };
    expect(secretInput(key, undefined)).toEqual({ type: 'input', secret: true, value: missing });
    expect(secretInput(key, '')).toEqual({ type: 'input', secret: true, value: missing });
  });
});

const parsedWith = (node: Record<string, unknown>) => {
  const document = JSON.parse(serializeManifest(createManifest('doc-a'))) as {
    sheets: { nodes: unknown[] }[];
  };
  document.sheets[0].nodes = [{ id: 'n1', type: 'secret', x: 1, y: 2, ...node }];
  return parseManifest(JSON.stringify(document));
};

describe('a Secret in a document', () => {
  it('has its name and form, and keeps what a newer BinEye added', () => {
    const node = { name: 'API_KEY', form: 'hex', later: { a: 1 } };
    const parsed = parsedWith(node);
    if (!parsed.success) throw new Error('refused');
    const { manifest } = parsed;
    const sheet = sheetFromDoc(manifest.sheets[0]);
    expect(sheet.nodes[0]).toMatchObject({ kind: 'secret', name: 'API_KEY', form: 'hex' });
    expect(sheetToDoc(sheet, manifest.sheets[0]).nodes).toEqual([
      { id: 'n1', type: 'secret', x: 1, y: 2, ...node },
    ]);
  });

  it.each(['', '1KEY', 'API-KEY', 'API KEY', 'ΚΛΕΙΔΙ', 'K'.repeat(65)])(
    'can’t have the name “%s”',
    name => expect(parsedWith({ name, form: 'text' }).success).toBe(false)
  );

  it('can have a name of 64 characters', () =>
    expect(parsedWith({ name: '_'.repeat(64), form: 'text' }).success).toBe(true));
});

it('a new Secret gets a name that no other has', () => {
  expect(newSecretName(new Set())).toBe('SECRET');
  expect(newSecretName(new Set(['SECRET', 'SECRET_3']))).toBe('SECRET_2');
});

it.each([
  ['API key', 'API_KEY'],
  ['Clé d’accès (2)', 'CLE_D_ACCES_2'],
  ['apiKey', 'apiKey'],
  ['2nd key', '_2ND_KEY'],
  ['κλειδί', 'SECRET'],
  ['', 'SECRET'],
  ['a b'.repeat(40), `A_B${'A_B'.repeat(40)}`.slice(0, 64)],
])('a node named “%s” becomes the secret %s', (from, name) => {
  const free = secretNameFrom(from, () => false);
  expect(free).toBe(name);
  const second = secretNameFrom(from, taken => taken === name);
  expect(second).toBe(`${name.slice(0, 62)}_2`);
  for (const made of [free, second])
    expect(parsedWith({ name: made, form: 'text' }).success).toBe(true);
});

describe('the secrets that variables are in an environment', () => {
  const { projectGraph } = graphProjection(id => opSpecs.find(spec => spec.id === id));
  const environment = (id: string, token: string) => ({
    ...{ id, name: id },
    values: { 'v-root': `${id}.example.com`, 'v-token': { secret: token } },
  });
  const variables = variablesOf({
    version: 1,
    groups: [
      {
        ...{ id: 'servers', name: 'Servers', picked: 'local' },
        variables: [
          { id: 'v-root', name: 'root' },
          { id: 'v-token', name: 'token' },
        ],
        environments: [environment('local', 'LOCAL_TOKEN'), environment('prod', 'PROD_TOKEN')],
      },
    ],
  });
  const at = { x: 0, y: 0 };
  const servers = { ...at, kind: 'variables' as const, group: 'servers' };
  const [definition] = variables.groups;
  const op = (id: string, name: string, params = {}): BmUiNode => ({
    ...{ ...at, id, kind: 'op', op: name, params },
    forms: {},
  });
  const template = (id: string, text: string) =>
    op(id, 'text.template.fill', { template: text, syntax: 'mustache', slots: '[]' });
  const wire = (from: string, to: string): BmEdge => {
    const [[node, port], [reader, input]] = [from.split('.'), to.split('.')];
    return { from: { node, port }, to: { node: reader, port: input } };
  };
  const nodes: BmUiNode[] = [
    { ...servers, id: 'picked', definition },
    { ...servers, id: 'fixed', environment: 'prod', definition },
    op('root', 'encode.hex.encode'),
    op('token', 'encode.hex.encode'),
    op('other', 'encode.hex.encode'),
    op('after', 'encode.hex.encode'),
    template('byRoot', '{{root}}'),
    template('byToken', '{{token}}'),
  ];
  const edges = [
    wire('picked.v-root', 'root.in'),
    wire('picked.v-token', 'token.in'),
    wire('fixed.v-token', 'other.in'),
    wire('other.out', 'after.in'),
  ];
  const sheet = { id: 's', displayName: 'S', nodes, edges, variables };

  it('go to the engine marked, each output by itself, and never as a text', () => {
    const values: Record<string, string> = { LOCAL_TOKEN: 'ab', PROD_TOKEN: 'cd' };
    const graph = projectGraph(sheet, () => null, { secretOf: name => values[name] });
    const inputs = Object.values(graph.nodes).filter(node => node.type === 'input');
    const inputsOf = (isSecret: boolean) =>
      inputs.filter(node => !!node.secret === isSecret).map(({ value }) => value);
    const [local, prod] = ['6162', '6364'].map(hex => ({ hex, valueType: 'text' }));
    expect(inputsOf(true)).toEqual([local, prod, local]);
    const root = { text: 'local.example.com', valueType: 'text' };
    expect(inputsOf(false)).toEqual([root, root]);
    const ids = Object.entries(graph.nodes).flatMap(([id, node]) =>
      node.type === 'input' && node.secret ? [id] : []
    );
    expect([...sheetSecrets(sheet)].filter(([id]) => ids.includes(id))).toEqual(
      ['LOCAL_TOKEN', 'PROD_TOKEN', 'LOCAL_TOKEN'].map((name, i) => [
        ids[i],
        expect.objectContaining({ name }),
      ])
    );
  });

  it('without a value their name goes', () => {
    const graph = projectGraph(sheet, () => null);
    expect(JSON.stringify(graph)).toContain('{"missing":"PROD_TOKEN","valueType":"text"}');
  });

  it('cover what is made with them, and nothing beside', () => {
    expect([...madeWithSecrets(sheet)].sort()).toEqual(['after', 'byToken', 'other', 'token']);
  });

  it('are the document’s, chosen or not, with its Secret nodes’', () => {
    const key = { kind: 'secret', name: 'KEY' };
    expect([...secretNamesIn([key], variables.raw)]).toEqual(['KEY', 'LOCAL_TOKEN', 'PROD_TOKEN']);
  });
});

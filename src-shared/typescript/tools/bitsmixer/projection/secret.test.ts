import { bytesToHex } from '../../../utils/hex';
import { createManifest, parseManifest, serializeManifest } from '../../../format/bitsmixer';
import { sheetFromDoc, sheetToDoc } from '../edit/manifest-glue';
import { newSecretName, secretBytes, secretInput, secretNameFrom } from './secret';
import type { BmUiNode } from './sheet';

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
  const secret = (name: string) => ({ kind: 'secret', name }) as BmUiNode;
  expect(newSecretName([])).toBe('SECRET');
  expect(newSecretName([secret('SECRET'), secret('SECRET_3')])).toBe('SECRET_2');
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

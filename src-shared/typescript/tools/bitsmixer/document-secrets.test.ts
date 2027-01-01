import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readSecretsBlock, type DocumentSecretsBlock } from './document-secrets';

interface Vector {
  block: DocumentSecretsBlock & { names: string[] };
}

const FILE = 'src-shared/cpp/bitsmixer/tests/document-secrets-vectors.json';
const vectors: Vector[] = JSON.parse(readFileSync(join(process.cwd(), FILE), 'utf8'));
const { block } = vectors[0];

test('a block tells its names without its password', () => {
  for (const { block: one } of vectors)
    expect(readSecretsBlock(one)).toEqual({ state: 'ok', names: one.names });
  expect(readSecretsBlock(undefined)).toBeNull();
});

test('a newer one tells the names it has where this version can read them', () => {
  const names = ['API_KEY'];
  expect(readSecretsBlock({ version: 2, names })).toEqual({ state: 'newer', names });
  expect(readSecretsBlock({ version: 2, names: { a: 1 } })).toEqual({ state: 'newer', names: [] });
  expect(readSecretsBlock({ version: 3 })).toEqual({ state: 'newer', names: [] });
});

test.each([
  ['null', null],
  ['a list', []],
  ['a text', 'x'],
  ['no version', { ...block, version: undefined }],
  ['a version that is no whole number', { ...block, version: 1.5 }],
  ['version 0', { ...block, version: 0 }],
  ['no key', { ...block, key: undefined }],
  ['no values', { ...block, values: undefined }],
  ['a name that is none', { ...block, names: ['no name'] }],
  ['a name twice', { ...block, names: ['A', 'A'] }],
])('%s is damaged', (_, value) => {
  expect(readSecretsBlock(value)).toMatchObject({ state: 'damaged' });
});

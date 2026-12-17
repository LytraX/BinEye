/**
 * @jest-environment node
 */
import { bitsmixerTexts, opSpecs } from 'virtual:bitsmixer-ops';
import type { OpenFailure } from '../tools/bitsmixer/links/rules';
import { errorKey, registerOpTexts } from '../tools/bitsmixer/ops';
import { withText } from './bitsmixer/texts';
import { withDocumentText } from './document-error';
import { hasText } from './texts';
import { runProgram } from './test-documents';
import { installHost } from './test-host';

beforeAll(() => {
  installHost({});
  registerOpTexts();
});

const SHEET = { nodes: [], edges: [] };
const noRef = () => undefined;

/** A value for each name a text takes */
const valuesOf = (text: string) =>
  Object.fromEntries([...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => [name, '7']));

type Texts = Record<string, string>;

/** Every error the engine or an op has a text for, by the key the engine gives */
function engineErrors(): [string, string][] {
  const { ops, engine } = bitsmixerTexts as unknown as {
    ops: Record<string, unknown>;
    engine: { errors: Texts };
  };
  const textsOf = (id: string) =>
    id.split('.').reduce<unknown>((tree, part) => (tree as Record<string, unknown>)[part], ops) as {
      errors?: Texts;
    };
  const keyed = (before: string, errors: Texts = {}) =>
    Object.entries(errors).map(([name, text]): [string, string] => [`${before}.${name}`, text]);
  return [
    ...keyed('engine.errors', engine.errors),
    ...opSpecs.flatMap(({ id }) => keyed(`${id}.errors`, textsOf(id).errors)),
  ].filter(([key]) => !/_(one|other)$/.test(key));
}

it('every error of the engine and the ops has its sentence', () => {
  const errors = engineErrors();
  expect(errors.length).toBeGreaterThan(300);
  for (const [key, text] of errors) {
    const said = withText(SHEET, { key, values: valuesOf(text) }, noRef).text ?? '';
    expect(hasText(errorKey(key))).toBe(true);
    expect(said).toMatch(/\S/);
    expect(said).not.toMatch(/\{\{|^\w+(\.\w+)+$/);
  }
});

it("every reason a file can't be opened has a sentence with its path", () => {
  const reasons: Record<OpenFailure, true> = {
    ...{ missing: true, denied: true, locked: true, virus: true, notRegular: true },
  };
  for (const reason of Object.keys(reasons)) {
    const error = { key: `cli.file.${reason}`, values: { path: 'a b.bin' } };
    expect(withDocumentText(error).text).toMatch(/a b\.bin.*\.$|a b\.bin.*\?$/);
  }
});

it.each([
  ['cli.source.network', { name: 'n.bin', path: '//far/n.bin' }, /n\.bin.*\/\/far\/n\.bin/],
  ['cli.output.neverReady', {}, /never comes/],
  ['cli.output.outOfTime', {}, /--max-time/],
  ['engine.errors.odd', { message: 'what it said' }, /what it said/],
  ['some.other.key', {}, /some\.other\.key/],
] as [string, Record<string, string>, RegExp][])('%s has one', (key, values, said) => {
  expect(withText(SHEET, { key, values }, noRef).text).toMatch(said);
});

it('a container error that has no words is still told', () => {
  expect(withDocumentText({ key: 'tools.bitsmixer.document.container.odd' }).text).toContain('odd');
});

it.each([
  ['is not there', 'none.bineye', 'There is no file at none.bineye.'],
  [
    'is no document',
    'zip.bineye',
    '“zip.bineye”: The provided document is not of a recognized format',
  ],
  [
    'is a newer one',
    'newer.bineye',
    '“newer.bineye”: This document was made with a newer version of BinEye. Update BinEye to open it',
  ],
])('a document that %s', async (_, path, said) => {
  const files = {
    '/work/zip.bineye': 'PK\u0003\u0004',
    '/work/newer.bineye': '{"tool":"words","version":99}',
  };
  for (const command of ['run', 'describe']) {
    const { exitCode, stdout, stderr } = await runProgram({ files }, [command, path]);
    expect({ exitCode, stdout }).toEqual({ exitCode: 3, stdout: '' });
    expect(stderr).toBe(`bineye-cli: ${said}\n`);
  }
});

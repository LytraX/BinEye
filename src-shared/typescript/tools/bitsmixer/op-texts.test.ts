/**
 * @jest-environment node
 *
 * The generated TypeScript module of every op's texts: built from the real texts files, rendered,
 * compiled and run, it holds every op's texts at its id's path and the engine's error texts, and
 * a built-in chain's (the test fixture's) under `chains`.
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { findOpDirs, loadChains } from './op-folders';
import { opFileSchema, opTextsSchema } from './op-spec';
import { buildOpTexts, placeholders, renderOpTextsModule, type TextTree } from './op-texts';

const OPS = path.resolve(__dirname, '../../../ops');

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
const ops = findOpDirs(OPS).map(dir => ({
  id: opFileSchema.parse(readJson(path.join(dir, 'op.json'))).id,
  texts: opTextsSchema.parse(readJson(path.join(dir, 'texts.en.json'))),
}));
const engine = readJson(path.join(OPS, 'engine.texts.en.json')) as {
  errors: Record<string, string>;
};

function at(tree: TextTree, key: string): unknown {
  let node: unknown = tree;
  for (const part of key.split('.')) node = (node as TextTree | undefined)?.[part];
  return node;
}

/** The module as the app would load it: rendered, compiled to JavaScript, run */
function load(source: string): TextTree {
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const sandbox = { exports: {} as Record<string, unknown> };
  vm.runInNewContext(js, sandbox);
  // Plain objects again: the sandbox's own Object prototype would fail toEqual
  return JSON.parse(JSON.stringify(sandbox.exports.bitsmixerTexts)) as TextTree;
}

describe('the generated texts module', () => {
  const tree = buildOpTexts(ops, engine);
  const loaded = load(renderOpTextsModule(tree));

  it('compiles to the same tree', () => {
    expect(loaded).toEqual(tree);
  });

  it.each(ops.map(o => [o.id, o] as const))("holds %s's texts at its id", (id, op) => {
    expect(at(loaded, `ops.${id}.title`)).toBe(op.texts.title);
    for (const [name, text] of Object.entries(op.texts.errors)) {
      // The key the engine gives ("<op id>.errors.<name>") resolves under ops
      expect(at(loaded, `ops.${id}.errors.${name}`)).toBe(text);
    }
  });

  it("holds the engine's error texts", () => {
    for (const [name, text] of Object.entries(engine.errors)) {
      expect(at(loaded, `engine.errors.${name}`)).toBe(text);
    }
  });

  it('explains the exact integer limit and operations that require a width', () => {
    expect(at(loaded, 'engine.errors.integerResultTooWide')).toBe(
      'The result needs more than 1,024 bits'
    );
    expect(at(loaded, 'engine.errors.chooseIntegerWidth')).toBe(
      'Choose a width with Change width to use this operation'
    );
  });

  it('uses i18next placeholders only', () => {
    const texts: string[] = [];
    const walk = (n: unknown) => {
      if (typeof n === 'string') texts.push(n);
      else if (n && typeof n === 'object') Object.values(n).forEach(walk);
    };
    walk(loaded);
    for (const t of texts) {
      // Single braces would show as written: every placeholder is {{name}}. A brace in
      // backticks is meant as written (Parse JSON's "Expected `,` or `}`"), as are JSON in
      // backticks and one after a dollar: a Template slot (`${name}`, `$${`)
      const stripped = t
        .replace(/\{\{\w+\}\}/g, '')
        .replace(/`(\{".*?\}|[{}])`/g, '')
        .replace(/\$\$?\{(\w+\})?/g, '');
      expect([t, /[{}]/.test(stripped)]).toEqual([t, false]);
    }
    expect(placeholders('at {{offset}}, 0x{{byte}}')).toEqual(['offset', 'byte']);
  });

  it('refuses an op id that is also a group', () => {
    expect(() =>
      buildOpTexts(
        [
          { id: 'a.b.c', texts: ops[0].texts },
          { id: 'a.b.c', texts: ops[0].texts },
        ],
        engine
      )
    ).toThrow('used twice');
  });

  it("holds a built-in chain's texts under chains.<id>, and no chains key while none ships", () => {
    expect('chains' in tree).toBe(false);
    const chains = loadChains(path.resolve(__dirname, '../../../ops-fixtures/chains')).map(c => ({
      id: c.chain.id,
      texts: c.texts as object,
    }));
    const withChains = load(renderOpTextsModule(buildOpTexts(ops, engine, chains)));
    expect(at(withChains, 'chains.encode.fixture.xor-reverse-hex.title')).toBe(
      'Mask, reverse to hex'
    );
    expect(at(withChains, 'chains.encode.fixture.xor-reverse-hex.params.p1.label')).toBe('Key');
    expect(at(withChains, 'chains.encode.fixture.reverse-hex.ports.o1.label')).toBe('Hex');
    // The ops' and the engine's texts are as they were
    expect(withChains.ops).toEqual(tree.ops);
    expect(withChains.engine).toEqual(tree.engine);
  });
});

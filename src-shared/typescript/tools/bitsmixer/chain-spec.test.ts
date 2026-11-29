/**
 * @jest-environment node
 *
 * The built-in chains' folders (bitsmixer-chains.md 2.8): every chain folder under src-shared/ops
 * passes the check, and so does the test fixture (src-shared/ops-fixtures/chains: two chains, one
 * inside the other, never shipped). Each of the check's refusals is shown on a broken copy of the
 * fixture. chain.schema.json agrees with the zod schema, and scripts/bitsmixer/lib/ops.mjs's
 * loadChains reads the same folders.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hashChain, readChains, type ChainDoc } from '../../format/bitsmixer';
import {
  builtInChainEntry,
  chainFileSchema,
  chainSchemaJson,
  chainTextsSchema,
  checkBuiltInChains,
  type ChainFolder,
  type OpCatalog,
} from './chain-spec';
import { builtInChainEntries } from './chain-entry';

const REPO = path.resolve(__dirname, '../../../..');
const OPS = path.join(REPO, 'src-shared/ops');
const FIXTURES = path.join(REPO, 'src-shared/ops-fixtures/chains');
const OUTER = 'encode/fixture-xor-reverse-hex';
const INNER = 'encode/fixture-reverse-hex';

const readJson = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
const readIf = (file: string): unknown => (fs.existsSync(file) ? readJson(file) : undefined);

/** Every chain folder under `root`, as the check reads it */
function chainFolders(root: string): ChainFolder[] {
  const found: ChainFolder[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const sub = path.join(dir, e.name);
      if (fs.existsSync(path.join(sub, 'chain.json'))) {
        const vdir = path.join(sub, 'vectors');
        found.push({
          rel: path.relative(root, sub).split(path.sep).join('/'),
          hasOp: fs.existsSync(path.join(sub, 'op.json')),
          chain: readJson(path.join(sub, 'chain.json')),
          definition: readIf(path.join(sub, 'definition.json')),
          texts: readIf(path.join(sub, 'texts.en.json')),
          vectors: fs.existsSync(vdir)
            ? fs
                .readdirSync(vdir)
                .filter(f => f.endsWith('.json'))
                .sort()
                .map(file => ({ file, doc: readJson(path.join(vdir, file)) }))
            : [],
        });
      } else if (!fs.existsSync(path.join(sub, 'op.json'))) walk(sub);
    }
  };
  walk(root);
  return found.sort((a, b) => a.rel.localeCompare(b.rel));
}

/** The ops of this tree, with their aliases, and which are effects */
function opCatalog(): OpCatalog {
  const ids = new Set<string>();
  const aliases = new Map<string, string>();
  const effects = new Set<string>();
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const sub = path.join(dir, e.name);
      const file = path.join(sub, 'op.json');
      if (!fs.existsSync(file)) {
        walk(sub);
        continue;
      }
      const spec = readJson(file) as {
        id: string;
        aliases?: string[];
        purity?: string;
        shape?: string;
      };
      ids.add(spec.id);
      for (const a of spec.aliases ?? []) aliases.set(a, spec.id);
      if (spec.purity === 'effect' || spec.shape === 'effect') effects.add(spec.id);
    }
  };
  walk(OPS);
  return { ids, aliases, isEffect: op => effects.has(op) };
}

const ops = opCatalog();
const fixture = chainFolders(FIXTURES);

/** A deep copy of the fixture with one folder changed */
function broken(rel: string, change: (f: ChainFolder) => void): ChainFolder[] {
  const copy = JSON.parse(JSON.stringify(fixture)) as ChainFolder[];
  const f = copy.find(x => x.rel === rel);
  if (!f) throw new Error(rel);
  change(f);
  return copy;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const def = (f: ChainFolder) => f.definition as Json;
const node = (f: ChainFolder, id: string) =>
  (def(f).sheet.nodes as Json[]).find(n => n.id === id) as Json;

/** The fixture's folders' entries, as a document embeds them */
function entries(folders: ChainFolder[]) {
  return folders.map(f =>
    builtInChainEntry(chainFileSchema.parse(f.chain), f.definition, chainTextsSchema.parse(f.texts))
  );
}

/** A folder's chain.json with the hash its definition has now (after a change made on purpose) */
function rehash(folders: ChainFolder[], rel: string) {
  const f = folders.find(x => x.rel === rel) as ChainFolder;
  const read = readChains(entries(folders));
  const entry = read.entries[folders.indexOf(f)];
  const hash =
    'definition' in entry ? entry.definition.hash : hashChain(entries([f])[0] as ChainDoc);
  (f.chain as Json).hash = hash;
}

describe('built-in chains', () => {
  it('chain.schema.json is the zod schema', () => {
    expect(readJson(path.join(OPS, 'chain.schema.json'))).toEqual(chainSchemaJson());
  });

  it('passes the check for every chain folder of src-shared/ops', () => {
    expect(checkBuiltInChains(chainFolders(OPS), ops)).toEqual([]);
  });

  it('has a fixture of two chains, one inside the other, with one promoted parameter', () => {
    expect(fixture.map(f => f.rel)).toEqual([INNER, OUTER]);
    const outer = fixture[1];
    expect(node(outer, 'n3')).toMatchObject({
      type: 'chain',
      chain: 'encode.fixture.reverse-hex',
      hash: (fixture[0].chain as Json).hash,
    });
    expect(def(outer).params).toHaveLength(1);
    expect(checkBuiltInChains(fixture, ops)).toEqual([]);
  });

  it("makes a folder's document entry: the definition with chain.json's identity and the card", () => {
    const [inner, outer] = entries(fixture);
    expect(outer).toMatchObject({
      id: 'encode.fixture.xor-reverse-hex',
      defVersion: 1,
      hash: (fixture[1].chain as Json).hash,
      history: [],
      card: {
        name: 'Mask, reverse to hex',
        description: expect.stringContaining('XOR with a key'),
        aliases: [],
        category: 'encode',
        colour: null,
      },
    });
    expect(inner.card).toMatchObject({ aliases: ['fixture'] });
    // As a document reads it: no reason, no changed-outside mark, the hash the folder records
    const read = readChains([inner, outer]);
    for (const e of read.entries) {
      expect('definition' in e && !e.changedOutside).toBe(true);
    }
  });

  it("pairs a bundler's chain.json and definition.json files by folder, the texts by id", () => {
    const at = (f: ChainFolder, file: string) => `../../src-shared/ops/${f.rel}/${file}`;
    const chainFiles = Object.fromEntries(fixture.map(f => [at(f, 'chain.json'), f.chain]));
    const definitionFiles = Object.fromEntries(
      fixture.map(f => [at(f, 'definition.json'), f.definition])
    );
    const texts = new Map(fixture.map(f => [(f.chain as Json).id, f.texts as Json]));
    // In the reverse order, as a glob may give them: sorted by id
    const got = builtInChainEntries(
      Object.fromEntries(Object.entries(chainFiles).reverse()),
      definitionFiles,
      id => texts.get(id) as never
    );
    expect(got).toEqual(entries(fixture));
    // A folder without its definition, or a chain without its texts, gives no entry
    delete definitionFiles[at(fixture[0], 'definition.json')];
    expect(
      builtInChainEntries(chainFiles, definitionFiles, id => texts.get(id) as never).map(e => e.id)
    ).toEqual(['encode.fixture.xor-reverse-hex']);
    expect(builtInChainEntries(chainFiles, definitionFiles, () => undefined)).toEqual([]);
    expect(builtInChainEntries({}, {}, () => undefined)).toEqual([]);
  });

  describe('refuses, naming the folder', () => {
    const problems = (folders: ChainFolder[]) => checkBuiltInChains(folders, ops);

    it('an id that is not op-style', () => {
      expect(problems(broken(OUTER, f => ((f.chain as Json).id = 'encode-fixture')))).toEqual([
        `${OUTER}: chain.json: id: isn't op-style (<category>.<family>.<name>)`,
      ]);
    });

    it("an id that is another chain's", () => {
      const p = problems(broken(OUTER, f => ((f.chain as Json).id = 'encode.fixture.reverse-hex')));
      expect(p).toContain(`${OUTER}: the id encode.fixture.reverse-hex is also ${INNER}'s`);
    });

    it("an id that is an op's id", () => {
      const p = problems(broken(OUTER, f => ((f.chain as Json).id = 'encode.hex.encode')));
      expect(p).toContain(`${OUTER}: the id encode.hex.encode is an op's id`);
    });

    it("an id that is an op's alias", () => {
      const alias = 'encode.fixture.alias';
      const catalog = { ...ops, aliases: new Map([[alias, 'encode.hex.encode']]) };
      const p = checkBuiltInChains(
        broken(OUTER, f => ((f.chain as Json).id = alias)),
        catalog
      );
      expect(p).toContain(`${OUTER}: the id ${alias} is an alias of encode.hex.encode`);
    });

    it("an id or a category that isn't the folder's", () => {
      const p = problems(broken(OUTER, f => ((f.chain as Json).category = 'bytes')));
      expect(p).toContain(`${OUTER}: the id and the category must start with the folder encode`);
    });

    it('a definition the document schema refuses', () => {
      const p = problems(broken(INNER, f => delete node(f, 'rv').op));
      expect(p[0]).toMatch(
        new RegExp(`^${INNER}: definition.json is refused: schema \\(detail node rv`)
      );
    });

    it('a definition with a File node (1.4)', () => {
      const p = problems(
        broken(INNER, f =>
          def(f).sheet.nodes.push({ id: 'f1', type: 'source', x: 0, y: 200, source: null })
        )
      );
      expect(p).toContain(`${INNER}: definition.json is refused: file (node f1)`);
    });

    it('a definition with a constant past its limit (1.4)', () => {
      const p = problems(
        broken(INNER, f => {
          node(f, 'c1').default = { form: 'text', value: 'x'.repeat(64 * 1024 + 1) };
        })
      );
      expect(p).toContain(
        `${INNER}: definition.json is refused: constant (label i1 default, bytes 65537)`
      );
    });

    it('a definition with an effect (1.4)', () => {
      const p = checkBuiltInChains(fixture, { ...ops, isEffect: op => op === 'encode.hex.encode' });
      expect(p).toContain(`${INNER}: definition.json is refused: effect (op encode.hex.encode)`);
    });

    it('a chain inside itself (1.4)', () => {
      // The inner chain uses the outer one, at its recorded hash
      const p = problems(
        broken(INNER, f => {
          const outer = fixture[1];
          def(f).sheet.nodes.push({
            id: 'n9',
            type: 'chain',
            x: 0,
            y: 200,
            chain: (outer.chain as Json).id,
            hash: (outer.chain as Json).hash,
            params: {},
          });
        })
      );
      expect(p).toContain(
        `${INNER}: definition.json is refused: cycle (nested Mask, reverse to hex)`
      );
    });

    it('chains nested deeper than 16 (1.4)', () => {
      // Seventeen copies of the inner chain, each inside the next
      const copies: ChainFolder[] = [];
      const base = fixture[0];
      for (let k = 0; k < 17; ++k) {
        const f = JSON.parse(JSON.stringify(base)) as ChainFolder;
        f.rel = `encode/deep-${k}`;
        (f.chain as Json).id = `encode.deep.c${k}`;
        if (k) {
          const below = copies[k - 1];
          def(f).sheet.nodes.push({
            id: 'deeper',
            type: 'chain',
            x: 0,
            y: 200,
            chain: (below.chain as Json).id,
            hash: (below.chain as Json).hash,
            params: {},
          });
        }
        copies.push(f);
        rehash(copies, f.rel);
      }
      const p = problems(copies);
      expect(p).toContain('encode/deep-16: definition.json is refused: depth');
      expect(p.filter(s => !s.startsWith('encode/deep-16'))).toEqual([]);
    });

    it("an inner op that isn't in this tree", () => {
      const p = problems(broken(INNER, f => (node(f, 'rv').op = 'bytes.order.backwards')));
      expect(p).toContain(
        `${INNER}: node rv uses the op bytes.order.backwards, which isn't in this tree`
      );
    });

    it("an inner chain that isn't in this tree: another id, or another hash", () => {
      const other = 'sha256:' + 'ab'.repeat(32);
      const p = problems(broken(OUTER, f => (node(f, 'n3').hash = other)));
      expect(p).toContain(
        `${OUTER}: uses the chain Reverse to hex at ${other}, which isn't a built-in chain in this tree`
      );
      const user = 'ch-' + '0'.repeat(32);
      const q = problems(broken(OUTER, f => (node(f, 'n3').chain = user)));
      expect(q).toContain(
        `${OUTER}: uses the chain ${user} at ${(fixture[0].chain as Json).hash}, which isn't a built-in chain in this tree`
      );
    });

    it("a recorded hash that isn't the definition's", () => {
      const p = problems(broken(INNER, f => (node(f, 'hx').params.letterCase = 'lower')));
      const now = hashChain(
        entries(broken(INNER, f => (node(f, 'hx').params.letterCase = 'lower')))[0] as ChainDoc
      );
      expect(p).toContain(
        `${INNER}: chain.json's hash ${(fixture[0].chain as Json).hash} isn't the definition's, ${now}`
      );
      // The chain that holds it names the old hash: that's no chain of this tree any more once the
      // inner chain's hash is recorded
      const q = broken(INNER, f => (node(f, 'hx').params.letterCase = 'lower'));
      rehash(q, INNER);
      expect(problems(q)).toEqual([
        `${OUTER}: uses the chain Reverse to hex at ${(fixture[0].chain as Json).hash}, which isn't a built-in chain in this tree`,
      ]);
    });

    it('a layout-only change keeps the recorded hash right', () => {
      const p = problems(
        broken(OUTER, f => {
          node(f, 'x1').x += 100;
          def(f).view.zoom = 2;
          node(f, 'c2').order = 1;
          node(f, 'c3').order = 0;
        })
      );
      expect(p).toEqual([]);
    });

    it("texts that don't cover every port and promoted parameter", () => {
      const p = problems(
        broken(OUTER, f => {
          const t = f.texts as Json;
          delete t.ports.o2;
          delete t.params.p1;
          t.ports.o9 = { label: 'Nine', tooltip: 'None' };
        })
      );
      expect(p).toEqual([
        `${OUTER}: texts.en.json has no port o2`,
        `${OUTER}: texts.en.json names the port o9, which the chain hasn't`,
        `${OUTER}: texts.en.json has no parameter p1`,
      ]);
    });

    it("English names that differ from the definition's", () => {
      const p = problems(
        broken(OUTER, f => {
          (f.texts as Json).ports.i1.label = 'Input';
          (f.texts as Json).params.p1.label = 'Mask';
        })
      );
      expect(p).toEqual([
        `${OUTER}: texts.en.json's port i1 is "Input", the definition's name "Data"`,
        `${OUTER}: texts.en.json's parameter p1 is "Mask", the definition's name "Key"`,
      ]);
    });

    it('no vectors, and vectors that name what the chain has not', () => {
      expect(problems(broken(INNER, f => (f.vectors = [])))).toEqual([`${INNER}: has no vectors`]);
      const p = problems(
        broken(OUTER, f => {
          const c = (f.vectors[0].doc as Json).cases[0];
          c.in = { i2: { text: 'x' } };
          c.params = { p2: 'x' };
          c.out = { o3: { text: 'x' } };
          delete (f.vectors[0].doc as Json).source;
        })
      );
      expect(p).toEqual([
        `${OUTER}: vectors/made.json names no source`,
        `${OUTER}: vectors/made.json: "two bytes, the key the inner XOR's own (5a)" gives i2, which isn't a Chain input`,
        `${OUTER}: vectors/made.json: "two bytes, the key the inner XOR's own (5a)" sets p2, which isn't a promoted parameter`,
        `${OUTER}: vectors/made.json: "two bytes, the key the inner XOR's own (5a)" expects o3, which isn't a Chain output`,
      ]);
    });

    it('a folder with op.json too', () => {
      expect(problems(broken(INNER, f => (f.hasOp = true)))).toEqual([
        `${INNER}: has chain.json and op.json: a folder is a chain or an op, never both`,
      ]);
    });
  });

  describe("lib/ops.mjs's loadChains", () => {
    const run = (dir: string, what = 'loadChains') =>
      spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import * as m from ${JSON.stringify(pathToFileURL(path.join(REPO, 'scripts/bitsmixer/lib/ops.mjs')).href)};
           try { const r = m.${what}(${JSON.stringify(dir)});
                 console.log(JSON.stringify(r.map(c => c.rel ?? c.spec.id))); }
           catch (e) { console.log('ERROR ' + e.message); }`,
        ],
        { encoding: 'utf8' }
      );

    it('reads the fixture, and loadOps skips its folders', () => {
      expect(JSON.parse(run(FIXTURES).stdout)).toEqual([INNER, OUTER]);
      expect(JSON.parse(run(FIXTURES, 'loadOps').stdout)).toEqual([]);
      expect(JSON.parse(run(OPS).stdout)).toEqual(chainFolders(OPS).map(f => f.rel));
    });

    it('refuses a folder with op.json and chain.json, both ways', () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-chains-'));
      try {
        const dir = path.join(tmp, INNER);
        fs.cpSync(path.join(FIXTURES, INNER), dir, { recursive: true });
        fs.copyFileSync(path.join(OPS, 'encode/hex-encode/op.json'), path.join(dir, 'op.json'));
        expect(run(tmp).stdout.trim()).toBe(
          `ERROR ${INNER}: has chain.json and op.json: a folder is a chain or an op`
        );
        expect(run(tmp, 'loadOps').stdout.trim()).toBe(
          `ERROR ${INNER}: has op.json and chain.json: a folder is an op or a chain`
        );
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });

    it('refuses a missing file', () => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-chains-'));
      try {
        const dir = path.join(tmp, INNER);
        fs.cpSync(path.join(FIXTURES, INNER), dir, { recursive: true });
        fs.rmSync(path.join(dir, 'texts.en.json'));
        expect(run(tmp).stdout.trim()).toBe(`ERROR ${INNER}: texts.en.json is missing`);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
});

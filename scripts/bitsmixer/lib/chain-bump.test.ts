/** @jest-environment node */
// The version check's chain rule (chain-bump.mjs, bitsmixer-chains.md 2.8). The module is an ES
// module that Jest doesn't load: each case runs it under Node, in a small git repository holding
// the test fixture's two chains as built-in ones, against the repository's first commit
import { spawnSync } from 'node:child_process';
import { spawnNode } from '../../jest/child-node';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = path.resolve(__dirname, '../../..');
const FIXTURES = path.join(REPO, 'src-shared/ops-fixtures/chains');
const href = (file: string) => JSON.stringify(pathToFileURL(path.join(__dirname, file)).href);
const INNER = 'src-shared/ops/encode/fixture-reverse-hex';
const OUTER = 'src-shared/ops/encode/fixture-xor-reverse-hex';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let repo: string;

function git(...args: string[]) {
  const r = spawnSync(
    'git',
    [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'core.autocrlf=false',
      ...args,
    ],
    { cwd: repo, encoding: 'utf8' }
  );
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

const read = (rel: string): Json => JSON.parse(fs.readFileSync(path.join(repo, rel), 'utf8'));
const write = (rel: string, v: unknown) =>
  fs.writeFileSync(path.join(repo, rel), JSON.stringify(v, null, 2));
const edit = (rel: string, change: (v: Json) => void) => {
  const v = read(rel);
  change(v);
  write(rel, v);
};

/** The rule's verdicts against `base` (the first commit), by chain id */
function verdicts(base = 'base'): Record<string, { ok: boolean; line: string }> {
  const script = `
    import path from 'node:path';
    import { chainVerdicts } from ${href('chain-bump.mjs')};
    const repo = ${JSON.stringify(repo)};
    const got = chainVerdicts(${JSON.stringify(base)}, path.join(repo, 'src-shared/ops'), repo);
    console.log(JSON.stringify(Object.fromEntries(got.map(v => [v.id, { ok: v.ok, line: v.line }]))));
  `;
  const r = spawnNode(['--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
  if (r.status !== 0 || r.stderr) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

/** hash-chains.mjs on the repository's chains: its status and what it printed */
function hashChains() {
  return spawnNode(
    [
      path.join(REPO, 'scripts/bitsmixer/hash-chains.mjs'),
      '--ops',
      path.join(repo, 'src-shared/ops'),
    ],
    { encoding: 'utf8' }
  );
}

/** The hash the inner chain's definition has now, by the page's code (hash-chains.mjs) */
function hashNow(): string {
  const r = hashChains();
  const m = r.stdout.match(/fixture-reverse-hex: sha256:\w+ -> (sha256:\w+)/);
  if (!m) throw new Error(r.stdout + r.stderr);
  return m[1];
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-chain-bump-'));
  fs.cpSync(FIXTURES, path.join(repo, 'src-shared/ops'), { recursive: true });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('tag', 'base');
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

const INNER_ID = 'encode.fixture.reverse-hex';
const OUTER_ID = 'encode.fixture.xor-reverse-hex';

describe("the version check's chain rule", () => {
  it('passes chains whose definitions are the base', () => {
    const v = verdicts();
    expect(v[INNER_ID]).toEqual({
      ok: true,
      line: `${INNER_ID}: unchanged definition (${read(`${INNER}/chain.json`).hash})`,
    });
    expect(v[OUTER_ID].ok).toBe(true);
  });

  it('passes a new chain', () => {
    fs.cpSync(path.join(repo, INNER), path.join(repo, 'src-shared/ops/encode/fixture-new'), {
      recursive: true,
    });
    edit('src-shared/ops/encode/fixture-new/chain.json', c => (c.id = 'encode.fixture.new'));
    expect(verdicts()['encode.fixture.new']).toEqual({
      ok: true,
      line: 'encode.fixture.new: new since base',
    });
  });

  it('passes a change to the card, the texts or the layout: the hash is the same', () => {
    edit(`${INNER}/texts.en.json`, t => {
      t.title = 'Reversed, as hex';
      t.ports.i1.label = 'Input';
    });
    edit(`${INNER}/chain.json`, c => (c.aliases = ['other']));
    edit(`${INNER}/definition.json`, d => {
      d.sheet.nodes[1].x += 300;
      d.sheet.nodes[0].name = 'Input';
      d.view = { zoom: 2, pan: { x: 10, y: 10 } };
    });
    expect(verdicts()[INNER_ID].ok).toBe(true);
  });

  it("refuses a changed chain without the base's hash first in its history", () => {
    const base = read(`${INNER}/chain.json`).hash as string;
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    const now = hashNow();
    edit(`${INNER}/chain.json`, c => (c.hash = now));
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition changed against base, but its history doesn't start with the base's hash ${base}`,
    });
    // Another hash first is refused the same
    edit(`${INNER}/chain.json`, c => (c.history = ['sha256:' + '1'.repeat(64), base]));
    expect(verdicts()[INNER_ID].ok).toBe(false);
  });

  it("refuses a changed chain whose chain.json still records the base's hash", () => {
    const base = read(`${INNER}/chain.json`).hash as string;
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    edit(`${INNER}/chain.json`, c => (c.history = [base]));
    expect(verdicts()[INNER_ID]).toEqual({
      ok: false,
      line: `${INNER_ID}: FAIL: its definition changed against base, but chain.json's hash is still the base's`,
    });
  });

  it("passes a changed chain with the base's hash first in its history", () => {
    const base = read(`${INNER}/chain.json`).hash as string;
    edit(`${INNER}/definition.json`, d => (d.sheet.nodes[2].params.letterCase = 'lower'));
    const now = hashNow();
    edit(`${INNER}/chain.json`, c => {
      c.hash = now;
      c.history = [base];
    });
    expect(verdicts()[INNER_ID]).toEqual({
      ok: true,
      line: `${INNER_ID}: ${base} -> ${now}, the base's hash first in its history`,
    });
    // The chain that holds it names the inner hash: its definition changed too, and the rule asks
    // the same of it
    edit(`${OUTER}/definition.json`, d => (d.sheet.nodes[3].hash = now));
    expect(verdicts()[OUTER_ID].ok).toBe(false);
  });
  // A port id the document's schema refuses: "inputs.0.port: expected an input port id"
  const malform = (d: Json) => (d.inputs[0].port = 'in');
  const field = String.raw`inputs\.0\.port: expected an input port id`;

  it('gives a FAIL line naming the folder and the field for a malformed base definition', () => {
    edit(`${INNER}/definition.json`, malform);
    git('commit', '-q', '-am', 'malformed');
    git('tag', 'malformed');
    git('checkout', '-q', 'base', '--', '.');
    const v = verdicts('malformed');
    expect(v[INNER_ID].ok).toBe(false);
    expect(v[INNER_ID].line).toMatch(
      new RegExp(String.raw`^${INNER_ID}: FAIL: ${INNER}: the base's definition\.json: ${field}$`)
    );
    // The chain beside it gets its own verdict
    expect(v[OUTER_ID].ok).toBe(true);
  });

  it('gives a FAIL line for a malformed definition in the tree', () => {
    edit(`${INNER}/definition.json`, malform);
    expect(verdicts()[INNER_ID].line).toMatch(
      new RegExp(String.raw`^${INNER_ID}: FAIL: ${INNER}: definition\.json: ${field}$`)
    );
  });

  it('hash-chains.mjs: FAIL lines for the folder and the chains holding it, exit 1, no stack trace', () => {
    edit(`${INNER}/definition.json`, malform);
    const r = hashChains();
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('');
    expect(r.stdout).toMatch(
      new RegExp(String.raw`/${INNER}: FAIL: definition\.json: ${field}$`, 'm')
    );
    // The chain holding it can't be resolved: one line, by the document reader's words
    expect(r.stdout).toMatch(
      new RegExp(
        String.raw`/${OUTER}: FAIL: definition\.json is refused: nested \(nested Reverse to hex\)$`,
        'm'
      )
    );
  });

  it("a file that isn't JSON: one FAIL line naming the folder and the file, from each reader", () => {
    fs.writeFileSync(path.join(repo, INNER, 'definition.json'), '{ "defVersion": 1,');
    const r = hashChains();
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('');
    const lines = r.stdout.split('\n').filter(l => l.includes(`/${INNER}: FAIL`));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/: FAIL: definition\.json isn't JSON: /);
    // The version rule: the folder's line, and verdicts for the others
    const v = verdicts();
    expect(v[INNER]).toEqual({
      ok: false,
      line: expect.stringMatching(
        new RegExp(String.raw`^${INNER}: FAIL: definition\.json isn't JSON: `)
      ),
    });
    expect(v[OUTER_ID]).toBeDefined();
  });

  it('a cycle is one FAIL line per folder', () => {
    // The inner chain holds the outer one, which holds it
    const outer = read(`${OUTER}/chain.json`);
    edit(`${INNER}/definition.json`, d => {
      d.sheet.nodes.push({
        id: 'cy',
        type: 'chain',
        x: 0,
        y: 0,
        chain: OUTER_ID,
        hash: outer.hash,
        params: {},
      });
    });
    const r = hashChains();
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('');
    for (const folder of [INNER, OUTER])
      expect(r.stdout.split('\n').filter(l => l.includes(`/${folder}: FAIL`))).toHaveLength(1);
    expect(r.stdout).toMatch(/is refused: cycle/);
  });

  it("reads a base's chain.json for its hash only: a field it lacks or has more is no FAIL", () => {
    // A base whose chain.json has a field this tree's schema doesn't know, and lacks since
    edit(`${INNER}/chain.json`, c => {
      c.later = true;
      delete c.since;
    });
    git('commit', '-q', '-am', 'older');
    git('tag', 'older');
    git('checkout', '-q', 'base', '--', '.');
    expect(verdicts('older')[INNER_ID]).toEqual({
      ok: true,
      line: `${INNER_ID}: unchanged definition (${read(`${INNER}/chain.json`).hash})`,
    });
  });
});

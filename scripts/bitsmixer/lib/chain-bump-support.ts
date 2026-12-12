/**
 * What the chain-bump suites share: a small git repository holding the fixture's two chains, and
 * the readers of the version check's rule (chain-bump.mjs) and of hash-chains.mjs run under Node
 */
import { spawnSync } from 'node:child_process';
import { spawnNode } from '../../jest/child-node';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const REPO = path.resolve(__dirname, '../../..');
const FIXTURES = path.join(REPO, 'src-shared/ops-fixtures/chains');
const href = (file: string) => JSON.stringify(pathToFileURL(path.join(__dirname, file)).href);
export const INNER = 'src-shared/ops/encode/fixture-reverse-hex';
export const OUTER = 'src-shared/ops/encode/fixture-xor-reverse-hex';

export type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let repo: string;

/** A path inside the test repository */
export const repoPath = (...rel: string[]) => path.join(repo, ...rel);

export function git(...args: string[]) {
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

export const read = (rel: string): Json =>
  JSON.parse(fs.readFileSync(path.join(repo, rel), 'utf8'));
export const write = (rel: string, v: unknown) =>
  fs.writeFileSync(path.join(repo, rel), JSON.stringify(v, null, 2));
export const edit = (rel: string, change: (v: Json) => void) => {
  const v = read(rel);
  change(v);
  write(rel, v);
};

/** The rule's verdicts against `base` (the first commit), by chain id */
export function verdicts(base = 'base'): Record<string, { ok: boolean; line: string }> {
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
export function hashChains() {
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
export function hashNow(): string {
  const r = hashChains();
  const m = r.stdout.match(/fixture-reverse-hex: sha256:\w+ -> (sha256:\w+)/);
  if (!m) throw new Error(r.stdout + r.stderr);
  return m[1];
}

/** A small git repository of the fixture chains, tagged `base`, made afresh for each test */
export function setUpChainRepo(): void {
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
}

export const INNER_ID = 'encode.fixture.reverse-hex';
export const OUTER_ID = 'encode.fixture.xor-reverse-hex';

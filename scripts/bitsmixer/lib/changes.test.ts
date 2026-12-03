/** @jest-environment node */
// changes.mjs is an ES module that Jest doesn't load: each case runs it under Node, in a small git
// repository made for the test, and reads back what it returns
import { spawnSync } from 'node:child_process';
import { spawnNode } from '../../jest/child-node';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHANGES = pathToFileURL(path.resolve(__dirname, 'changes.mjs')).href;

const OP_CPP = `// Doubles each byte
#include "op.h"

/* The output is as long as the input */
int run(int n) {
  return n + 1; // one more
}
const char *name = "double // not a comment";
`;

let repo: string;

function put(file: string, text: string) {
  const p = path.join(repo, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}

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

/** changedCode, changedOps and fuzzPlan against the first commit, run under Node */
function selection(): { code: string[]; ops: string[]; plan: { mode: string; ops: string[] } } {
  const script = `
    import path from 'node:path';
    import { changedCode, changedOps, fuzzPlan } from ${JSON.stringify(CHANGES)};
    const repo = ${JSON.stringify(repo)};
    const ops = [
      { spec: { id: 'bytes.double.run' }, dir: path.join(repo, 'src-shared/ops/bytes/double') },
      { spec: { id: 'bytes.halve.run' }, dir: path.join(repo, 'src-shared/ops/bytes/halve') },
    ];
    const base = 'base';
    const plan = fuzzPlan(base, ops, repo);
    console.log(JSON.stringify({
      code: changedCode(base, [], repo).sort(),
      ops: changedOps(base, ops, repo),
      plan: { mode: plan.mode, ops: plan.ops },
    }));
  `;
  const r = spawnNode(['--input-type=module', '-e', script], {
    cwd: repo,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-changes-'));
  git('init', '-q');
  for (const op of ['double', 'halve']) {
    put(`src-shared/ops/bytes/${op}/${op}.cpp`, OP_CPP);
    put(`src-shared/ops/bytes/${op}/op.json`, `{ "id": "bytes.${op}.run", "version": 1 }\n`);
    put(`src-shared/ops/bytes/${op}/vectors/${op}.json`, '{ "cases": [] }\n');
  }
  put('scripts/bitsmixer/lib/helper.mjs', '// Reads the ops\nexport const a = 1;\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  git('tag', 'base');
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe('what changed as code', () => {
  it('a comment-only change in an op and in a core script selects nothing', () => {
    put(
      'src-shared/ops/bytes/double/double.cpp',
      OP_CPP.replace('// Doubles each byte', '// Doubles every byte, in place')
        .replace('/* The output is as long as the input */', '/* As long as the input */')
        .replace(' // one more', '')
    );
    put('scripts/bitsmixer/lib/helper.mjs', '// Reads every op folder\nexport const a = 1;\n');
    expect(selection()).toEqual({ code: [], ops: [], plan: { mode: 'none', ops: [] } });
  });

  it('a code change selects that op, for its size and for the fuzzer', () => {
    put('src-shared/ops/bytes/double/double.cpp', OP_CPP.replace('n + 1', 'n + 2'));
    expect(selection()).toEqual({
      code: ['src-shared/ops/bytes/double/double.cpp'],
      ops: ['bytes.double.run'],
      plan: { mode: 'ops', ops: ['bytes.double.run'] },
    });
  });

  it('a change inside a string is code', () => {
    put('src-shared/ops/bytes/halve/halve.cpp', OP_CPP.replace('not a comment', 'still not one'));
    const s = selection();
    expect(s.code).toEqual(['src-shared/ops/bytes/halve/halve.cpp']);
    expect(s.ops).toEqual(['bytes.halve.run']);
  });

  it("a JSON change counts as changed: op.json selects its op, the vectors aren't built in", () => {
    put('src-shared/ops/bytes/double/op.json', '{ "id": "bytes.double.run", "version": 2 }\n');
    put('src-shared/ops/bytes/halve/vectors/halve.json', '{ "cases": [{}] }\n');
    expect(selection()).toEqual({
      code: [
        'src-shared/ops/bytes/double/op.json',
        'src-shared/ops/bytes/halve/vectors/halve.json',
      ],
      ops: ['bytes.double.run'],
      plan: { mode: 'ops', ops: ['bytes.double.run', 'bytes.halve.run'] },
    });
  });

  it('a code change in a core script runs every target', () => {
    put('scripts/bitsmixer/lib/helper.mjs', '// Reads the ops\nexport const a = 2;\n');
    const s = selection();
    expect(s.code).toEqual(['scripts/bitsmixer/lib/helper.mjs']);
    expect(s.plan.mode).toBe('all');
  });
});

describe("an op's examples and its version", () => {
  /** changedExampleResults of two examples.json texts, run under Node */
  function changedResults(before: unknown, now: unknown): string[] {
    const script = `
      import { changedExampleResults } from ${JSON.stringify(CHANGES)};
      const [before, now] = JSON.parse(process.argv[1]);
      console.log(JSON.stringify(changedExampleResults(before, now)));
    `;
    const r = spawnNode(
      [
        '--input-type=module',
        '-e',
        script,
        JSON.stringify([JSON.stringify(before), JSON.stringify(now)]),
      ],
      { cwd: repo, encoding: 'utf8' }
    );
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout);
  }
  const graph = (text: string) => ({
    nodes: { src: { type: 'input', value: { text } }, up: { type: 'op', op: 'text.case.change' } },
    wires: [{ from: 'src.out', to: 'up.in' }],
  });
  const example = (id: string, text: string, out: string) => ({
    id,
    source: 'written by hand',
    graph: graph(text),
    steps: [{ name: 'out', request: { node: 'up' }, expect: { outcome: 'value', out: { text: out } } }],
  });
  const file = (...examples: unknown[]) => ({ examples });

  it('the same graph and request with another expected result is a change', () => {
    expect(
      changedResults(file(example('upper', 'abc', 'ABC')), file(example('upper', 'abc', 'ABX')))
    ).toEqual(['upper / out']);
  });

  it('an example added, an example gone, or one that runs another graph changes nothing', () => {
    const before = file(example('upper', 'abc', 'ABC'), example('gone', 'x', 'X'));
    const now = file(example('upper', 'abd', 'ABD'), example('added', 'y', 'Y'));
    expect(changedResults(before, now)).toEqual([]);
  });

  it('an unchanged file changes nothing', () => {
    const same = file(example('upper', 'abc', 'ABC'));
    expect(changedResults(same, same)).toEqual([]);
  });
});

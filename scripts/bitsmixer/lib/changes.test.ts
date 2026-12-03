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
  /** A function of changes.mjs called with these arguments, run under Node */
  function call<T>(fn: string, ...args: unknown[]): T {
    const script = `
      import { ${fn} } from ${JSON.stringify(CHANGES)};
      console.log(JSON.stringify(${fn}(...JSON.parse(process.argv[1]))));
    `;
    const r = spawnNode(['--input-type=module', '-e', script, JSON.stringify(args)], {
      cwd: repo,
      encoding: 'utf8',
    });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout) as T;
  }
  const changedResults = (before: unknown, now: unknown) =>
    call<{ name: string; ops: string[] }[]>(
      'changedExampleResults',
      JSON.stringify(before),
      JSON.stringify(now)
    );
  const graph = (text: string) => ({
    nodes: {
      src: { type: 'input', value: { text } },
      up: { type: 'op', op: 'text.case.change' },
      trim: { type: 'op', op: 'text.trim.trim' },
    },
    wires: [
      { from: 'src.out', to: 'up.in' },
      { from: 'up.out', to: 'trim.in' },
    ],
  });
  const example = (id: string, text: string, out: string, step = 'out') => ({
    id,
    source: 'written by hand',
    graph: graph(text),
    steps: [{ name: step, request: { node: 'trim' }, expect: { outcome: 'value', out: { text: out } } }],
  });
  const file = (...examples: unknown[]) => ({ examples });
  const ops = ['text.case.change', 'text.trim.trim'];

  it('the same graph and request with another expected result is a change, with its ops', () => {
    expect(
      changedResults(file(example('upper', 'abc', 'ABC')), file(example('upper', 'abc', 'ABX')))
    ).toEqual([{ name: 'upper / out', ops }]);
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

  it('a rename with a changed result is a change, named as it is now', () => {
    const before = file(example('upper', 'abc', 'ABC', 'out'));
    const now = file(example('to-upper', 'abc', 'ABX', 'the upper-case text'));
    expect(changedResults(before, now)).toEqual([
      { name: 'to-upper / the upper-case text', ops },
    ]);
  });

  it("a rename alone, or the graph's members in another order, changes nothing", () => {
    const before = file(example('upper', 'abc', 'ABC', 'out'));
    const renamed = example('to-upper', 'abc', 'ABC', 'the upper-case text');
    const { nodes, wires } = renamed.graph;
    const reordered = { ...renamed, graph: { wires, nodes: { trim: nodes.trim, up: nodes.up, src: nodes.src } } };
    expect(changedResults(before, file(renamed))).toEqual([]);
    expect(changedResults(before, file(reordered))).toEqual([]);
  });

  /** The verdicts of the version check on these entries: which ops fail */
  const failing = (entries: unknown[]) =>
    call<{ id: string; ok: boolean; line: string }[]>('opVersionVerdicts', entries, 'base');
  const changedExample = { name: 'upper / out', ops: ['text.case.change', 'text.trim.trim'] };
  const entry = (id: string, base: number, version: number, reasons: string[] = [], examples: unknown[] = []) => ({
    id,
    base,
    version,
    reasons,
    examples,
  });

  it("a helper op changed and bumped: the example's own op passes, and its line names the helper", () => {
    const v = failing([
      entry('text.case.change', 1, 1, [], [changedExample]),
      entry('text.trim.trim', 1, 2, ['trim.cpp changed']),
    ]);
    expect(v.map(x => x.ok)).toEqual([true, true]);
    expect(v[0].line).toBe(
      'text.case.change: unchanged code and outputs (version 1); the example "upper / out" changed with text.trim.trim, which changed'
    );
  });

  it("the example's own op changed without a bump, no helper changed: it fails", () => {
    const v = failing([
      entry('text.case.change', 1, 1, [], [changedExample]),
      entry('text.trim.trim', 1, 1),
    ]);
    expect(v.map(x => x.ok)).toEqual([false, true]);
    expect(v[0].line).toBe(
      `text.case.change: FAIL: version 1 wasn't raised, but the expected result of the example "upper / out" changed`
    );
  });

  it('both changed: only the op that was not bumped fails', () => {
    expect(
      failing([
        entry('text.case.change', 1, 2, ['case.cpp changed'], [changedExample]),
        entry('text.trim.trim', 1, 1, ['trim.cpp changed']),
      ]).map(x => x.ok)
    ).toEqual([true, false]);
    expect(
      failing([
        entry('text.case.change', 1, 1, ['case.cpp changed'], [changedExample]),
        entry('text.trim.trim', 1, 2, ['trim.cpp changed']),
      ]).map(x => x.ok)
    ).toEqual([false, true]);
  });
});

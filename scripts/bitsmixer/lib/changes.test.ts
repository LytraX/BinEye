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
function selection(): {
  code: string[];
  ops: string[];
  plan: { mode: string; ops: string[] };
} {
  const { code, ops, plan } = sizeSelection();
  return { code, ops, plan };
}

/** The same, with engineCodeChanges: what the size step compares and measures */
function sizeSelection(): {
  code: string[];
  ops: string[];
  engine: string[];
  plan: { mode: string; ops: string[] };
} {
  const script = `
    import path from 'node:path';
    import { changedCode, changedOps, engineCodeChanges, fuzzPlan } from ${JSON.stringify(CHANGES)};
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
      engine: engineCodeChanges(base, repo),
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
    put(
      'src-shared/ops/bytes/double/op.json',
      '{ "id": "bytes.double.run", "version": 2, "aliases": ["twice"] }\n'
    );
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

  it("an op.json whose version alone was raised is no size to measure; the fuzzer's plan keeps it", () => {
    put('src-shared/ops/bytes/double/op.json', '{ "id": "bytes.double.run", "version": 2 }\n');
    expect(selection()).toEqual({
      code: ['src-shared/ops/bytes/double/op.json'],
      ops: [],
      plan: { mode: 'ops', ops: ['bytes.double.run'] },
    });
  });

  it('a changed caption or example is no size to measure', () => {
    put('src-shared/ops/bytes/double/texts.en.json', '{ "examples": { "one": "One byte" } }\n');
    put('src-shared/ops/bytes/double/examples.json', '{ "examples": [] }\n');
    expect(sizeSelection().ops).toEqual([]);
  });

  it('a changed format description runs the interpreter over it', () => {
    put('src-shared/formats/tar.bmf', 'format "tar" { version 1; }\n');
    expect(selection().plan).toEqual({ mode: 'ops', ops: ['format-views'] });
  });

  it('a code change in a core script runs every target', () => {
    put('scripts/bitsmixer/lib/helper.mjs', '// Reads the ops\nexport const a = 2;\n');
    const s = selection();
    expect(s.code).toEqual(['scripts/bitsmixer/lib/helper.mjs']);
    expect(s.plan.mode).toBe('all');
  });
});

describe('what the size step measures', () => {
  const LIB = 'src-shared/cpp/bineye/record/';

  beforeEach(() => {
    // double includes the record library, halve doesn't
    put('src-shared/ops/bytes/double/double.cpp', `#include "record/record.h"\n${OP_CPP}`);
    put(`${LIB}record.h`, '#pragma once\nint record();\n');
    put(`${LIB}record.cpp`, '#include "record.h"\nint record() { return 1; }\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'record');
    git('tag', '-f', 'base');
  });

  it("record/ changed alone, its includers' versions raised: the engine's code, no op's", () => {
    put(`${LIB}record.cpp`, '#include "record.h"\nint record() { return 2; }\n');
    put('src-shared/ops/bytes/double/op.json', '{ "id": "bytes.double.run", "version": 2 }\n');
    const s = sizeSelection();
    expect(s.ops).toEqual([]);
    expect(s.engine).toEqual([`${LIB}record.cpp`]);
  });

  it("a change in one op's folder measures that op", () => {
    put('src-shared/ops/bytes/halve/halve.cpp', OP_CPP.replace('n + 1', 'n + 3'));
    const s = sizeSelection();
    expect(s.ops).toEqual(['bytes.halve.run']);
    expect(s.engine).toEqual(['src-shared/ops/bytes/halve/halve.cpp']);
  });

  it("what isn't compiled in the engine is none of its code: JSON, comments, tests, the CLI", () => {
    put(
      'src-shared/ops/bytes/halve/op.json',
      '{ "id": "bytes.halve.run", "action": "generate" }\n'
    );
    put('src-shared/ops/bytes/halve/vectors/halve.json', '{ "cases": [1] }\n');
    put(`${LIB}record.h`, '#pragma once\n// Said again\nint record();\n');
    put('src-shared/cpp/bitsmixer/tests/new.cpp', 'int t;\n');
    put('src-shared/cpp/headless/main.cpp', 'int m;\n');
    expect(sizeSelection().engine).toEqual([]);
  });

  it('another library version is a change of the engine', () => {
    put('vcpkg.json', '{ "dependencies": ["zstd"] }\n');
    expect(sizeSelection().engine).toEqual(['vcpkg.json']);
  });

  it('a new op is measured', () => {
    fs.rmSync(path.join(repo, 'src-shared/ops/bytes/halve'), { recursive: true });
    git('add', '-A');
    git('commit', '-q', '-m', 'no halve');
    git('tag', '-f', 'base');
    put('src-shared/ops/bytes/halve/halve.cpp', OP_CPP);
    put('src-shared/ops/bytes/halve/op.json', '{ "id": "bytes.halve.run", "version": 1 }\n');
    expect(sizeSelection().ops).toEqual(['bytes.halve.run']);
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
    steps: [
      { name: step, request: { node: 'trim' }, expect: { outcome: 'value', out: { text: out } } },
    ],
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
    expect(changedResults(before, now)).toEqual([{ name: 'to-upper / the upper-case text', ops }]);
  });

  it("a rename alone, or the graph's members in another order, changes nothing", () => {
    const before = file(example('upper', 'abc', 'ABC', 'out'));
    const renamed = example('to-upper', 'abc', 'ABC', 'the upper-case text');
    const { nodes, wires } = renamed.graph;
    const reordered = {
      ...renamed,
      graph: { wires, nodes: { trim: nodes.trim, up: nodes.up, src: nodes.src } },
    };
    expect(changedResults(before, file(renamed))).toEqual([]);
    expect(changedResults(before, file(reordered))).toEqual([]);
  });

  /** The verdicts of the version check on these entries: which ops fail */
  const failing = (entries: unknown[]) =>
    call<{ id: string; ok: boolean; line: string }[]>('opVersionVerdicts', entries, 'base');
  const changedExample = { name: 'upper / out', ops: ['text.case.change', 'text.trim.trim'] };
  const entry = (
    id: string,
    base: number,
    version: number,
    reasons: string[] = [],
    examples: unknown[] = []
  ) => ({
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
      `text.case.change: FAIL: version 1 must be 2: it's 1 in base, and the expected result of the example "upper / out" changed`
    );
  });

  it('a helper op that may have changed is named as the other one to raise', () => {
    const helper = { ...entry('text.trim.trim', 1, 1), maybe: ['op.json'] };
    const [own] = failing([entry('text.case.change', 1, 1, [], [changedExample]), helper]);
    expect(own.ok).toBe(false);
    expect(own.line).toContain(
      'the example "upper / out" changed, unless it changed with text.trim.trim'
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

  it("a change put down to a helper op asks the base's version of the example's op", () => {
    const helper = entry('text.trim.trim', 5, 6, ['trim.cpp changed']);
    const own = (version: number) =>
      failing([entry('text.case.change', 5, version, [], [changedExample]), helper])[0];
    expect(own(5).ok).toBe(true);
    expect(own(6).ok).toBe(false);
    expect(own(6).line).toMatch(/^text\.case\.change: FAIL: version 6 must be 5: /);
  });

  it("changed: the base's version + 1; unchanged: the base's; new: 1; nothing else", () => {
    const op = (id: string, base: number | null, version: number, reasons: string[] = []) => ({
      id,
      base,
      version,
      reasons,
      examples: [],
    });
    const v = failing([
      ...[5, 6, 7].map(n => op(`changed-${n}`, 5, n, ['case.cpp changed'])),
      ...[4, 5, 6].map(n => op(`same-${n}`, 5, n)),
      ...[0, 1, 2].map(n => op(`new-${n}`, null, n)),
    ]);
    expect(v.filter(x => x.ok).map(x => x.id)).toEqual(['changed-6', 'same-5', 'new-1']);
    expect(v.filter(x => !x.ok).map(x => x.line)).toEqual([
      "changed-5: FAIL: version 5 must be 6: it's 5 in base, and case.cpp changed",
      "changed-7: FAIL: version 7 must be 6: it's 5 in base, and case.cpp changed",
      "same-4: FAIL: version 4 must be 5: it's 5 in base, with unchanged code and outputs",
      "same-6: FAIL: version 6 must be 5: it's 5 in base, with unchanged code and outputs",
      "new-0: FAIL: version 0 must be 1: it's new since base",
      "new-2: FAIL: version 2 must be 1: it's new since base",
    ]);
  });
});

describe("the format descriptions' versions", () => {
  const DIR = 'src-shared/formats';
  const bmf = (version: number, type = 'u8') =>
    `# A test\nformat "t" {\n  title "T";\n  version ${version};\n  root r;\n}\nstruct r { ${type} a; }\n`;

  /** formatVersionVerdicts of the test repository against `base` */
  function verdicts(): { id: string; ok: boolean; line: string }[] {
    const script = `
      import path from 'node:path';
      import { formatVersionVerdicts } from ${JSON.stringify(CHANGES)};
      const repo = ${JSON.stringify(repo)};
      console.log(JSON.stringify(formatVersionVerdicts('base', path.join(repo, '${DIR}'), repo)));
    `;
    const r = spawnNode(['--input-type=module', '-e', script], { cwd: repo, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout);
  }

  beforeEach(() => {
    for (const name of ['changed-5', 'changed-6', 'changed-7', 'same-5', 'same-6', 'note']) {
      put(`${DIR}/${name}.bmf`, bmf(5));
    }
    git('add', '-A');
    git('commit', '-q', '-m', 'formats');
    git('tag', '-f', 'base');
  });

  it("changed: the base's + 1; unchanged: the base's; new: 1", () => {
    for (const version of [5, 6, 7]) put(`${DIR}/changed-${version}.bmf`, bmf(version, 'u16'));
    // The version's own number isn't a change of the description
    put(`${DIR}/same-6.bmf`, bmf(6));
    put(`${DIR}/note.bmf`, `// Another comment\n${bmf(5)}`);
    put(`${DIR}/new-1.bmf`, bmf(1));
    put(`${DIR}/new-2.bmf`, bmf(2));
    const v = verdicts();
    expect(v.filter(x => x.ok).map(x => x.id)).toEqual(
      ['changed-6', 'new-1', 'note', 'same-5'].map(n => `format ${n}.bmf`)
    );
    expect(v.filter(x => !x.ok).map(x => x.line)).toEqual([
      "format changed-5.bmf: FAIL: version 5 must be 6: it's 5 in base, and its description changed",
      "format changed-7.bmf: FAIL: version 7 must be 6: it's 5 in base, and its description changed",
      "format new-2.bmf: FAIL: version 2 must be 1: it's new since base",
      "format same-6.bmf: FAIL: version 6 must be 5: it's 5 in base, with an unchanged description",
    ]);
  });
});

describe('the last release', () => {
  /** lastRelease of the test repository, or the error it throws */
  function release(): string {
    const script = `
      import { lastRelease } from ${JSON.stringify(CHANGES)};
      try {
        console.log(lastRelease(${JSON.stringify(repo)}));
      } catch (e) {
        console.log('error: ' + e.message);
      }
    `;
    const r = spawnNode(['--input-type=module', '-e', script], { cwd: repo, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  }
  const commit = (tag: string) => {
    git('commit', '-q', '--allow-empty', '-m', tag);
    git('tag', tag);
  };

  it('no release tag is an error that says to fetch the tags', () => {
    expect(release()).toMatch(/^error: no release tag .*git fetch --tags/);
    commit('v4.3.0-beta.1');
    commit('ext-v1.0.4');
    expect(release()).toMatch(/^error: no release tag /);
  });

  it("is the newest by its numbers, not a pre-release's, and one HEAD descends from", () => {
    commit('v4.9.0');
    commit('v4.10.0');
    commit('v4.9.1');
    commit('v4.11.0-rc.1');
    expect(release()).toBe('v4.10.0');
    // A release on another branch isn't HEAD's
    git('checkout', '-q', '-b', 'other');
    commit('v5.0.0');
    git('checkout', '-q', '-');
    expect(release()).toBe('v4.10.0');
  });
});

describe("the record library's files an op includes", () => {
  /** includedRecordFiles for an op of the test repository, and changedCode over them */
  function included(): { files: string[]; changed: string[] } {
    const script = `
      import path from 'node:path';
      import { changedCode, includedRecordFiles } from ${JSON.stringify(CHANGES)};
      const repo = ${JSON.stringify(repo)};
      const op = { spec: { id: 'record.edit.set' }, dir: path.join(repo, 'src-shared/ops/record/set') };
      const files = includedRecordFiles(op, repo);
      console.log(JSON.stringify({ files, changed: changedCode('base', files, repo) }));
    `;
    const r = spawnNode(['--input-type=module', '-e', script], { cwd: repo, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return JSON.parse(r.stdout);
  }
  const LIB = 'src-shared/cpp/bineye/record/';

  beforeEach(() => {
    put('src-shared/ops/record/set/set.cpp', '#include "engine/op.h"\n#include "record/edit.h"\n');
    put(`${LIB}edit.h`, '#pragma once\n#include "record.h"\n#include "core/rope.h"\nint edit();\n');
    put(`${LIB}edit.cpp`, '#include "edit.h"\n#include "convert.h"\nint edit() { return 1; }\n');
    put(`${LIB}record.h`, '#pragma once\n#include "names.inc"\n');
    put(`${LIB}record.cpp`, '#include "record.h"\nint r = 1;\n');
    put(`${LIB}names.inc`, '"a", "b",\n');
    put(`${LIB}convert.h`, '#pragma once\nint convert();\n');
    put(`${LIB}convert.cpp`, '#include "convert.h"\n#include "convert_internal.h"\n');
    put(`${LIB}convert_internal.h`, '#pragma once\n');
    // The code of convert_internal.h, which it includes first
    put(`${LIB}convert_toml.cpp`, '#include "convert_internal.h"\nint toml = 1;\n');
    // Neither included nor the code of an included header
    put(`${LIB}json_index.h`, '#pragma once\n#include "record.h"\n');
    put(`${LIB}json_index.cpp`, '#include "json_index.h"\nint j = 1;\n');
    put(`${LIB}stray.cpp`, '#include "json_index.h"\n#include "record.h"\nint s = 1;\n');
    // More code of record.h, which has a .cpp of its own name too
    put(`${LIB}record_more.cpp`, '#include "record.h"\nint m = 1;\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'record');
    git('tag', '-f', 'base');
  });

  it('follows the includes through the library, each header with its .cpp, never past it', () => {
    expect(included().files).toEqual(
      [
        'convert.cpp',
        'convert.h',
        'convert_internal.h',
        'convert_toml.cpp',
        'edit.cpp',
        'edit.h',
        'names.inc',
        'record.cpp',
        'record.h',
        'record_more.cpp',
      ].map(f => LIB + f)
    );
  });

  it("a code change to an included file is the op's change; one elsewhere, or a comment, isn't", () => {
    put(`${LIB}edit.cpp`, '#include "edit.h"\n#include "convert.h"\nint edit() { return 2; }\n');
    put(`${LIB}convert_toml.cpp`, '#include "convert_internal.h"\n// a note\nint toml = 1;\n');
    put(`${LIB}json_index.cpp`, '#include "json_index.h"\nint j = 2;\n');
    expect(included().changed).toEqual([`${LIB}edit.cpp`]);
    put(`${LIB}convert_toml.cpp`, '#include "convert_internal.h"\nint toml = 2;\n');
    expect(included().changed.sort()).toEqual([`${LIB}convert_toml.cpp`, `${LIB}edit.cpp`]);
  });
});

it('every file of the shared engine code is the code of some op', () => {
  const script = `
    import fs from 'node:fs';
    import path from 'node:path';
    import { codeReader, includedFiles, SHARED_LIB } from ${JSON.stringify(CHANGES)};
    import { loadOps, REPO } from ${JSON.stringify(CHANGES.replace('changes.mjs', 'ops.mjs'))};
    const code = codeReader();
    const reached = new Set(loadOps().flatMap(op => {
      const { own, core } = includedFiles(op, REPO, code);
      return [...own, ...core];
    }));
    const files = fs.readdirSync(path.join(REPO, SHARED_LIB), { recursive: true })
      .map(f => f.replaceAll(path.sep, '/'))
      .filter(f => /\\.(cpp|h|inc)$/.test(f));
    console.log(JSON.stringify(files.filter(f => !reached.has(SHARED_LIB + f)).sort()));
  `;
  const r = spawnNode(['--input-type=module', '-e', script], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr);
  // json_check is the desktop host's own, data_folder both programs', and secrets/ is the host's and
  // the engine's session's. Another file here: its first include isn't the header that declares it, and
  // a change of it would be no op's
  expect(JSON.parse(r.stdout)).toEqual([
    'core/data_folder.h',
    'record/json_check.cpp',
    'record/json_check.h',
    'secrets/crypto.cpp',
    'secrets/crypto.h',
    'secrets/json_text.cpp',
    'secrets/json_text.h',
  ]);
});

describe('an example run with an op that is gone', () => {
  it('says the op was removed, and another that changed, changed', () => {
    const script = `
      import { opVersionVerdicts } from ${JSON.stringify(CHANGES)};
      const ex = { name: 'upper / out', ops: ['text.case.change', 'text.gone.op', 'text.trim.trim'] };
      console.log(JSON.stringify(opVersionVerdicts([
        { id: 'text.case.change', base: 1, version: 1, reasons: [], examples: [ex] },
        { id: 'text.trim.trim', base: 1, version: 2, reasons: ['trim.cpp changed'], examples: [] },
      ], 'base')));
    `;
    const r = spawnNode(['--input-type=module', '-e', script], { cwd: repo, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    const [own] = JSON.parse(r.stdout) as { ok: boolean; line: string }[];
    expect(own.ok).toBe(true);
    expect(own.line).toBe(
      'text.case.change: unchanged code and outputs (version 1); the example "upper / out" changed with text.trim.trim, which changed, and with text.gone.op, which was removed'
    );
  });
});

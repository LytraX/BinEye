/** @jest-environment node */
// The chain vectors' plan (chain-plan.mjs): which chains `--op` and `--chain` select, read from the
// projected graph forms, and the clean failures of a folder no reader can take. The module is an
// ES module with top-level imports that Jest doesn't load: each case runs it under Node, on the
// test fixture's chains (copied when a case breaks one)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = path.resolve(__dirname, '../../..');
const OPS = path.join(REPO, 'src-shared/ops');
const FIXTURES = path.join(REPO, 'src-shared/ops-fixtures/chains');

const CONVERSION = 'encode.fixture.conversion';
const LIMITED = 'encode.fixture.limited';
const INNER = 'encode.fixture.reverse-hex';
const NEWER = 'encode.fixture.reverse-hex-newer';
const OUTER = 'encode.fixture.xor-reverse-hex';
const ALL = [CONVERSION, LIMITED, INNER, NEWER, OUTER];

interface Plan {
  error?: string;
  runs?: { id: string; rel: string; problem?: string }[];
  projected?: string[];
}

/** chainPlan's result on `roots` with `options`: the runs and the ids of the forms it holds */
function plan(options: object, roots = [OPS, FIXTURES]): Plan {
  const script = `
    import { chainPlan } from ${JSON.stringify(pathToFileURL(path.join(__dirname, 'chain-plan.mjs')).href)};
    const p = await chainPlan(${JSON.stringify(roots)}, ${JSON.stringify(options)});
    console.log(JSON.stringify(p.error ? { error: p.error } : {
      runs: p.runs.map(r => ({ id: r.id, rel: r.rel, ...(r.problem ? { problem: r.problem } : {}) })),
      projected: Object.values(p.chains).map(c => c.id).sort(),
    }));
  `;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
  });
  if (r.status !== 0 || r.stderr) throw new Error(r.stderr);
  return JSON.parse(r.stdout);
}

const ids = (p: Plan) => (p.runs ?? []).map(r => r.id);

describe("the chain vectors' selection", () => {
  it('runs every chain with no selection', () => {
    const p = plan({});
    expect(ids(p)).toEqual(ALL);
    expect(p.projected).toEqual(ALL);
  });

  it.each([
    // An op of the sheets: Reverse is in the inner chain, which two others hold
    ['bytes.order.reverse', ALL],
    ['bits.logic.xor', [OUTER]],
    // A converter's op
    ['text.encoding.encode', [CONVERSION]],
    // Ops only the projection adds: the List input's, the Tree pin's, the Check's summary and
    // the size it compares
    ['list.make.lines', [CONVERSION]],
    ['list.shape.item-at', [CONVERSION]],
    ['math.logic.checks', [CONVERSION]],
    ['bytes.measure.size', [CONVERSION]],
    ['hash.sha2.sha256', []],
  ])('--op %s runs the chains whose graph forms run it', (op, want) => {
    const p = plan({ op });
    expect(ids(p)).toEqual(want);
    // The runner gets the forms of those chains and of the chains inside them
    const inner = want.some(id => id !== INNER && id !== CONVERSION) ? [INNER] : [];
    expect(p.projected).toEqual([...new Set([...want, ...inner])].sort());
  });

  it('--chain runs that chain, with only it and the chains inside it projected', () => {
    expect(plan({ chain: LIMITED })).toEqual({
      runs: [{ id: LIMITED, rel: 'src-shared/ops-fixtures/chains/encode/fixture-limited' }],
      projected: [LIMITED, INNER],
    });
    expect(plan({ chain: CONVERSION }).projected).toEqual([CONVERSION]);
  });

  it('an unknown --chain is an error, not a crash', () => {
    expect(plan({ chain: 'encode.fixture.none' })).toEqual({
      error: 'no built-in chain encode.fixture.none',
    });
  });
});

describe("the plan's clean failures", () => {
  let tmp: string;
  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-chain-plan-'));
    fs.cpSync(FIXTURES, tmp, { recursive: true });
  });
  afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const rel = (p: string) => path.relative(REPO, p).split(path.sep).join('/');
  const problems = (p: Plan) => (p.runs ?? []).filter(r => r.problem);

  it("a definition.json that isn't JSON fails its folder and the chains holding it", () => {
    fs.writeFileSync(
      path.join(tmp, 'encode/fixture-reverse-hex/definition.json'),
      '{ "defVersion": 1,'
    );
    const p = plan({}, [OPS, tmp]);
    expect(problems(p)).toEqual([
      expect.objectContaining({
        id: LIMITED,
        problem: expect.stringMatching(/^definition\.json is refused: missing/),
      }),
      expect.objectContaining({
        id: OUTER,
        problem: expect.stringMatching(/^definition\.json is refused: missing/),
      }),
      {
        id: `${rel(tmp)}/encode/fixture-reverse-hex`,
        rel: `${rel(tmp)}/encode/fixture-reverse-hex`,
        problem: expect.stringMatching(/^definition\.json isn't JSON: /),
      },
    ]);
    // The chain that doesn't need it still runs
    expect(ids(p)).toContain(CONVERSION);
    expect(p.projected).toEqual([CONVERSION, NEWER]);
  });

  it('a chain.json without an id, and an id in two roots', () => {
    const file = path.join(tmp, 'encode/fixture-conversion/chain.json');
    const chain = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete chain.id;
    fs.writeFileSync(file, JSON.stringify(chain));
    const p = plan({}, [FIXTURES, tmp]);
    expect(problems(p)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rel: `${rel(tmp)}/encode/fixture-conversion`,
          problem: 'chain.json has no id',
        }),
        expect.objectContaining({
          rel: `${rel(tmp)}/encode/fixture-limited`,
          problem: `chain.json's id ${LIMITED} is also src-shared/ops-fixtures/chains/encode/fixture-limited's`,
        }),
      ])
    );
    // The first root's folders run
    expect(ids(p).slice(0, ALL.length)).toEqual(ALL);
  });

  it('a folder with op.json too', () => {
    fs.copyFileSync(
      path.join(OPS, 'encode/hex-encode/op.json'),
      path.join(tmp, 'encode/fixture-limited/op.json')
    );
    expect(problems(plan({}, [OPS, tmp]))).toEqual([
      expect.objectContaining({
        rel: `${rel(tmp)}/encode/fixture-limited`,
        problem: 'has chain.json and op.json: a folder is a chain or an op',
      }),
    ]);
  });
});

describe('test-engine.mjs', () => {
  it('an unknown --chain is one line and exit 2, before any runner', () => {
    const r = spawnSync(
      process.execPath,
      [
        path.join(REPO, 'scripts/bitsmixer/test-engine.mjs'),
        '--build',
        path.join(os.tmpdir(), 'bm-no-build'),
        '--chain',
        'encode.fixture.none',
      ],
      { encoding: 'utf8' }
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toBe('');
    expect(r.stdout.trim()).toBe('FAIL: --chain: no built-in chain encode.fixture.none');
  });
});

describe("the engine workflow's paths", () => {
  // The repository's TypeScript modules chain-plan.mjs imports, and everything they import
  const ENTRIES = [
    'src-shared/typescript/tools/bitsmixer/chain-spec.ts',
    'src-shared/typescript/tools/bitsmixer/projection/index.ts',
    'src-shared/typescript/tools/bitsmixer/encodings/encodings.ts',
    'src-shared/typescript/tools/bitsmixer/op-folders.ts',
  ];
  const IMPORT =
    /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

  function closure(): string[] {
    const seen = new Set<string>();
    const stack = [...ENTRIES];
    while (stack.length) {
      const file = stack.pop() as string;
      if (seen.has(file)) continue;
      seen.add(file);
      for (const m of fs.readFileSync(path.join(REPO, file), 'utf8').matchAll(IMPORT)) {
        const spec = m[1] ?? m[2];
        if (!spec.startsWith('.')) continue;
        const base = path.posix.normalize(path.posix.join(path.posix.dirname(file), spec));
        const found = [base, `${base}.ts`, `${base}/index.ts`].find(
          f => fs.existsSync(path.join(REPO, f)) && fs.statSync(path.join(REPO, f)).isFile()
        );
        if (!found) throw new Error(`${file}: ${spec} isn't found`);
        stack.push(found);
      }
    }
    return [...seen].sort();
  }

  /** The paths a trigger of the workflow lists */
  function paths(trigger: 'pull_request' | 'push'): string[] {
    const text = fs.readFileSync(path.join(REPO, '.github/workflows/bitsmixer-engine.yml'), 'utf8');
    const block = text.slice(text.indexOf(`  ${trigger}:\n`)).split(/\n {2}\w/)[0];
    return Array.from(block.matchAll(/^ {6}- '([^']+)'$/gm), m => m[1]);
  }

  const covers = (list: string[], file: string) =>
    list.some(p => (p.endsWith('/**') ? file.startsWith(p.slice(0, -2)) : file === p));

  it.each(['pull_request', 'push'] as const)(
    '%s lists every module the chain plan runs',
    trigger => {
      const list = paths(trigger);
      expect(list.length).toBeGreaterThan(10);
      expect(closure().filter(f => !covers(list, f))).toEqual([]);
    }
  );
});

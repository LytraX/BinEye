/** @jest-environment node */
// What the version check takes for a change of an op (op-changes.mjs, vcpkg-ports.mjs), and the
// verdicts on it. The modules are ES modules that Jest doesn't load: each case runs them under
// Node, in a small git repository with a few ops, against its first commit
import { spawnSync } from 'node:child_process';
import { spawnNode } from '../../jest/child-node';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const module_ = (name: string) => JSON.stringify(pathToFileURL(path.resolve(__dirname, name)).href);

let root: string;
let repo: string;

function put(file: string, text: string | object, at = repo) {
  const p = path.join(at, file);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, typeof text === 'string' ? text : JSON.stringify(text));
}

function git(args: string[], cwd = repo): string {
  const config = ['user.name=test', 'user.email=test@example.com', 'core.autocrlf=false'];
  const r = spawnSync('git', [...config.flatMap(c => ['-c', c]), ...args], {
    cwd,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

const OPS = 'src-shared/ops';
const LIB = 'src-shared/cpp/bineye';
const ENGINE = 'src-shared/cpp/bitsmixer';
const PORT = 'src-shared/cpp/vcpkg-ports/zstd';

const opJson = (id: string, more: object = {}) => ({ id, version: 1, params: [], ...more });
const COOKIE = opJson('web.cookie.parse', { notes: ['One'], aliases: ['jar'] });
const UNPACK = opJson('compress.zstd.unpack', {
  params: [{ id: 'most', shared: 'mostOutput' }],
  library: { vcpkg: 'zstd' },
});
const READ = opJson('parse.format.read', { formats: ['tar', 'zip'] });
const PACK = opJson('compress.zlib.pack', { library: [{ vcpkg: 'zlib' }, { vcpkg: 'fmt' }] });

const vectors = (hex: string) => ({ cases: [{ name: 'one', in: {}, out: { out: { hex } } }] });
const bmf = (version: number, type = 'u8') =>
  `format "t" {\n  title "T";\n  version ${version};\n  root r;\n}\nstruct r { ${type} a; }\n`;
const shared = (max: number) => ({ params: { mostOutput: { type: 'int', max }, other: {} } });
const vcpkgConfig = (baseline: string, repository = '') => ({
  'default-registry': { kind: 'git', baseline, repository },
});

/** A repository that stands for vcpkg's: a baseline a commit, newest last */
function vcpkgRepository(...zlib: string[]): { url: string; baselines: string[] } {
  const dir = path.join(root, 'vcpkg');
  fs.mkdirSync(dir);
  git(['init', '-q'], dir);
  // A fetch of one commit by its name, as the public hosts allow it
  git(['config', 'uploadpack.allowAnySHA1InWant', 'true'], dir);
  git(['config', 'uploadpack.allowFilter', 'true'], dir);
  const baselines = zlib.map(version => {
    const versions = { zlib: { baseline: version, 'port-version': 0 }, fmt: { baseline: '11' } };
    put('versions/baseline.json', { default: versions }, dir);
    put('ports/zlib/portfile.cmake', `# ${version}\n`, dir);
    git(['add', '-A'], dir);
    git(['commit', '-q', '-m', version], dir);
    return git(['rev-parse', 'HEAD'], dir);
  });
  return { url: pathToFileURL(dir).href, baselines };
}

/** The verdicts' lines on the four ops, by id, or the error that stops the check */
function lines(vcpkg?: string): Record<string, string> {
  const script = `
    import fs from 'node:fs';
    import path from 'node:path';
    import { opVersionVerdicts } from ${module_('changes.mjs')};
    import { opEntries } from ${module_('op-changes.mjs')};
    const repo = ${JSON.stringify(repo)};
    const ops = ['web/cookie', 'compress/unpack', 'parse/read', 'compress/pack'].map(d => {
      const dir = path.join(repo, '${OPS}', d);
      return { dir, spec: JSON.parse(fs.readFileSync(path.join(dir, 'op.json'), 'utf8')) };
    });
    try {
      const entries = opEntries('base', ops, { repo, vcpkg: ${JSON.stringify(vcpkg) ?? 'undefined'} });
      const verdicts = opVersionVerdicts(entries, 'base');
      console.log(JSON.stringify(Object.fromEntries(verdicts.map(v => [v.id, v.line]))));
    } catch (e) {
      console.log(JSON.stringify({ error: e.message }));
    }
  `;
  // The folder the baseline is fetched into is made here, so a case sees what is left of it
  const tmp = path.join(root, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const r = spawnNode(['--input-type=module', '-e', script], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, TMPDIR: tmp, TEMP: tmp, TMP: tmp },
  });
  if (r.status !== 0) throw new Error(r.stderr);
  expect(fs.readdirSync(tmp)).toEqual([]);
  return JSON.parse(r.stdout);
}

/** The lines of the ops that aren't unchanged */
function changedLines(vcpkg?: string): string[] {
  return Object.values(lines(vcpkg)).filter(l => !/: unchanged code and outputs/.test(l));
}

const raise = (folder: string, spec: object, version: number) =>
  put(`${OPS}/${folder}/op.json`, { ...spec, version });

function commitBase() {
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'base']);
  git(['tag', '-f', 'base']);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-op-changes-'));
  repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(['init', '-q']);
  // Cookie's code includes its category's header, and through it the record library and the core
  put(`${OPS}/web/cookie/cookie.cpp`, '#include "../web.h"\nint cookie = 1;\n');
  put(`${OPS}/web/web.h`, '#include "engine/op.h"\n#include "record/record.h"\nint web = 1;\n');
  put(`${LIB}/record/record.h`, '#include "core/rope.h"\n');
  put(`${LIB}/record/record.cpp`, '#include "record.h"\nint record = 1;\n');
  put(`${LIB}/core/rope.h`, 'int rope();\n');
  put(`${LIB}/core/rope.cpp`, '#include "rope.h"\nint rope() { return 1; }\n');
  put(`${LIB}/core/unused.h`, 'int unused = 1;\n');
  put(`${ENGINE}/engine/op.h`, 'struct Op {};\n');
  for (const op of ['unpack', 'pack']) put(`${OPS}/compress/${op}/${op}.cpp`, `int ${op} = 1;\n`);
  put(`${OPS}/parse/read/read.cpp`, 'int read = 1;\n');
  put(`${OPS}/parse/read/vectors/tar.json`, vectors('00'));
  put(`${OPS}/web/cookie/vectors/cookie.json`, vectors('00'));
  raise('web/cookie', COOKIE, 1);
  raise('compress/unpack', UNPACK, 1);
  raise('compress/pack', PACK, 1);
  raise('parse/read', READ, 1);
  put(`${OPS}/shared-params.json`, shared(10));
  put('src-shared/formats/tar.bmf', bmf(1));
  put('src-shared/formats/zip.bmf', bmf(1));
  put('vcpkg.json', { dependencies: ['zlib'] });
  put('vcpkg-configuration.json', vcpkgConfig('0'.repeat(40)));
  put(`${PORT}/vcpkg.json`, { name: 'zstd', version: '1.5.7' });
  put(`${PORT}/fix.patch`, 'one\n');
  commitBase();
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe("a change of the op's own", () => {
  it("is one in its category's header, and in what that includes", () => {
    put(`${OPS}/web/web.h`, '#include "engine/op.h"\n#include "record/record.h"\nint web = 2;\n');
    expect(changedLines()).toEqual([
      "web.cookie.parse: FAIL: version 1 must be 2: it's 1 in base, and web/web.h changed",
    ]);
    put(`${LIB}/record/record.cpp`, '#include "record.h"\nint record = 2;\n');
    raise('web/cookie', COOKIE, 2);
    expect(changedLines()).toEqual([
      'web.cookie.parse: version 1 -> 2 (record/record.cpp changed; web/web.h changed)',
    ]);
  });

  it("is one in libarchive's sources, for an op that reads an archive through them", () => {
    const user = `${LIB}/compress/libarchive_data`;
    put(`${user}.h`, 'int data();\n');
    put(`${user}.cpp`, '#include "compress/libarchive_data.h"\n#include <archive.h>\n');
    put('src-shared/cpp/libarchive/upstream/rar.c', 'int rar = 1;\n');
    put(`${OPS}/compress/unpack/unpack.cpp`, '#include "compress/libarchive_data.h"\n');
    commitBase();
    put('src-shared/cpp/libarchive/upstream/rar.c', 'int rar = 2;\n');
    expect(changedLines()).toEqual([
      "compress.zstd.unpack: FAIL: version 1 must be 2: it's 1 in base, and libarchive changed",
    ]);
  });

  it('is no change once it is changed back, and no version above passes then', () => {
    put(`${OPS}/web/cookie/cookie.cpp`, '#include "../web.h"\nint cookie = 2;\n');
    raise('web/cookie', COOKIE, 2);
    expect(changedLines()).toEqual(['web.cookie.parse: version 1 -> 2 (cookie.cpp changed)']);
    put(`${OPS}/web/cookie/cookie.cpp`, '#include "../web.h"\nint cookie = 1;\n');
    expect(changedLines()).toEqual([
      "web.cookie.parse: FAIL: version 2 must be 1: it's 1 in base, with unchanged code and outputs",
    ]);
  });
});

describe("a change that may be the op's", () => {
  it("is one in the core its code includes: the base's version and the next pass, with why", () => {
    put(`${LIB}/core/rope.cpp`, '#include "rope.h"\nint rope() { return 2; }\n');
    put(`${LIB}/core/unused.h`, 'int unused = 2;\n');
    const why = 'it may have changed (core/rope.cpp changed)';
    expect(changedLines()).toEqual([`web.cookie.parse: version 1: ${why}`]);
    raise('web/cookie', COOKIE, 2);
    expect(changedLines()).toEqual([`web.cookie.parse: version 1 -> 2: ${why}`]);
    raise('web/cookie', COOKIE, 3);
    expect(changedLines()).toEqual([
      `web.cookie.parse: FAIL: version 3 must be 1 or 2: it's 1 in base, and ${why}`,
    ]);
  });

  it('asks for the raise with a changed expected result', () => {
    put(`${ENGINE}/engine/op.h`, 'struct Op { int a; };\n');
    put(`${OPS}/web/cookie/vectors/cookie.json`, vectors('01'));
    expect(changedLines()).toEqual([
      'web.cookie.parse: FAIL: version 1 must be 2: it\'s 1 in base, and the expected result of "one" (cookie.json) changed',
    ]);
  });

  it('is one of its op.json, the version and the texts aside, and of a shared parameter it has', () => {
    raise('web/cookie', { ...COOKIE, notes: ['Two'], aliases: [] }, 1);
    expect(changedLines()).toEqual([]);
    raise('web/cookie', { ...COOKIE, params: [{ id: 'strict', type: 'bool' }] }, 1);
    put(`${OPS}/shared-params.json`, shared(20));
    expect(changedLines()).toEqual([
      'web.cookie.parse: version 1: it may have changed (op.json changed)',
      "compress.zstd.unpack: version 1: it may have changed (shared-params.json's mostOutput changed)",
    ]);
  });

  it('is one of our port of its library at the same version; another version is a change', () => {
    put(`${PORT}/fix.patch`, 'two\n');
    expect(changedLines()).toEqual([
      'compress.zstd.unpack: version 1: it may have changed (our port of its library zstd changed)',
    ]);
    put(`${PORT}/vcpkg.json`, { name: 'zstd', version: '1.6.0' });
    expect(changedLines()).toEqual([
      "compress.zstd.unpack: FAIL: version 1 must be 2: it's 1 in base, and its library zstd changed (1.5.7#0 -> 1.6.0#0)",
    ]);
  });
});

describe("a changed description's results", () => {
  it('are put down to it, and the op keeps its version; its own code stays a reason', () => {
    put('src-shared/formats/tar.bmf', bmf(2, 'u16'));
    put(`${OPS}/parse/read/vectors/tar.json`, vectors('01'));
    const note =
      'the expected result of "one" (tar.json) changed with the format description tar, which changed';
    expect(lines()['parse.format.read']).toBe(
      `parse.format.read: unchanged code and outputs (version 1); ${note}`
    );
    raise('parse/read', READ, 2);
    expect(lines()['parse.format.read']).toMatch(/: FAIL: version 2 must be 1: /);
    put(`${OPS}/parse/read/read.cpp`, 'int read = 2;\n');
    expect(lines()['parse.format.read']).toBe(
      `parse.format.read: version 1 -> 2 (read.cpp changed); ${note}`
    );
  });

  it("are the op's own when the description that changed isn't one it reads", () => {
    put('src-shared/formats/png.bmf', bmf(1));
    put(`${OPS}/parse/read/vectors/tar.json`, vectors('01'));
    expect(lines()['parse.format.read']).toMatch(/: FAIL: version 1 must be 2: /);
  });
});

describe('a moved vcpkg baseline', () => {
  const packed =
    "compress.zlib.pack: FAIL: version 1 must be 2: it's 1 in base, and its library zlib changed (1.3.0#0 -> 1.3.1#0)";

  it('fetches the one before from the repository it names, with a clone or without', () => {
    const { url, baselines } = vcpkgRepository('1.3.0', '1.3.1');
    put('vcpkg-configuration.json', vcpkgConfig(baselines[0], url));
    commitBase();
    put('vcpkg-configuration.json', vcpkgConfig(baselines[1], url));
    expect(changedLines()).toEqual([packed]);
    // A clone as a build's: the newest commit alone
    const clone = path.join(root, 'clone');
    git(['clone', '-q', '--depth', '1', url, clone], root);
    expect(changedLines(clone)).toEqual([packed]);
  });

  it('stops the check only when the fetch fails too', () => {
    const { url, baselines } = vcpkgRepository('1.3.0');
    put('vcpkg-configuration.json', vcpkgConfig(baselines[0], url));
    expect(lines().error).toMatch(
      /^vcpkg's baseline 0{40} isn't in a clone .* fetching it from .* failed: /
    );
  });

  it("an override that pins the baseline's version is no change; another version is", () => {
    const { url, baselines } = vcpkgRepository('1.3.0');
    put('vcpkg-configuration.json', vcpkgConfig(baselines[0], url));
    commitBase();
    put('vcpkg.json', { overrides: [{ name: 'zlib', version: '1.3.0' }] });
    expect(changedLines()).toEqual([]);
    put('vcpkg.json', { overrides: [{ name: 'zlib', version: '1.3.0', 'port-version': 2 }] });
    expect(changedLines()).toEqual([packed.replace('1.3.1#0', '1.3.0#2')]);
  });
});

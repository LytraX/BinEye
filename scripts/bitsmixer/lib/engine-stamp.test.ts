/** @jest-environment node */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GENERATOR_DIR,
  SOURCE_FILES,
  sourceFiles,
  sourcesHash,
  STAMP_FILE,
  staleReason,
  writeStamp,
} from './engine-stamp';

let root: string;
let repo: string;
let engine: string;

function put(dir: string, rel: string, text: string) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-stamp-'));
  repo = path.join(root, 'repo');
  engine = path.join(root, 'bm-wasm');
  put(repo, 'src-shared/cpp/bineye/core/rope.cpp', 'int rope() { return 1; }\n');
  put(repo, 'src-shared/cpp/CMakeLists.txt', 'project(bm)\n');
  put(repo, 'src-shared/ops/bytes/reverse/op.json', '{"id":"reverse"}\n');
  put(repo, 'src-shared/formats/tar.bmf', 'format "tar" { version 1; }\n');
  put(repo, 'scripts/bitsmixer/gen-op-table.mjs', '// generator\n');
  put(repo, 'scripts/bitsmixer/gen-formats.mjs', '// the descriptions\n');
  put(repo, 'vcpkg.json', '{}\n');
  put(repo, 'scripts/bitsmixer/lib/ops.mjs', '// ops\n');
  put(repo, 'scripts/bitsmixer/lib/notes.txt', 'not the generator\n');
  put(repo, 'src-shared/typescript/tools/bitsmixer/web/transport.ts', 'export {};\n');
  put(engine, 'bm-engine-worker.mjs', 'glue');
  put(engine, 'bm-engine-worker.wasm', 'wasm');
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

it('lists the engine, the ops, the format descriptions, the generators and the libraries, sorted', () => {
  expect(sourceFiles(repo)).toEqual([
    'scripts/bitsmixer/gen-formats.mjs',
    'scripts/bitsmixer/gen-op-table.mjs',
    'scripts/bitsmixer/lib/ops.mjs',
    'src-shared/cpp/CMakeLists.txt',
    'src-shared/cpp/bineye/core/rope.cpp',
    'src-shared/formats/tar.bmf',
    'src-shared/ops/bytes/reverse/op.json',
    'vcpkg.json',
  ]);
});

it('names files that are there, and every module the generators import', () => {
  const root = path.resolve(__dirname, '../../..');
  expect(SOURCE_FILES.filter(f => !fs.existsSync(path.join(root, f)))).toEqual([]);
  const seen = new Set<string>();
  const visit = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    for (const m of text.matchAll(/(?:from|import)\s+'(\.[^']+)'/g)) {
      visit(path.posix.join(path.posix.dirname(file), m[1]));
    }
  };
  SOURCE_FILES.filter(f => f.startsWith('scripts/')).forEach(visit);
  const sources = new Set(sourceFiles(root));
  expect([...seen].some(f => f.startsWith(`${GENERATOR_DIR}/`))).toBe(true);
  expect([...seen].filter(f => !sources.has(f))).toEqual([]);

  // The build makes the op table again when one of them changes: lib/ by its folder, the page's
  // modules by name
  const cmake = fs.readFileSync(path.join(root, 'src-shared/cpp/bitsmixer/CMakeLists.txt'), 'utf8');
  expect(cmake).toContain(`"\${BM_REPO}/${GENERATOR_DIR}/*.mjs"`);
  const modules = [...seen].filter(f => !f.startsWith('scripts/'));
  expect(modules).not.toEqual([]);
  expect(modules.filter(f => !cmake.includes(`"\${BM_REPO}/${f}"`))).toEqual([]);
});

it('says an engine without a stamp is stale (built before the stamp, or by hand)', () => {
  expect(staleReason(engine, repo)).toMatch(
    /bm-engine-worker\.stamp\.json is missing or unreadable/
  );
});

it('ships an engine built from the current sources', () => {
  writeStamp(engine, sourcesHash(repo));
  expect(staleReason(engine, repo)).toBeNull();
  // Other sources don't matter, nor do the pages beside the engine's
  put(repo, 'src-shared/ops/SOURCES.md', '# Sources\n');
  put(repo, 'src-shared/typescript/tools/bitsmixer/web/transport.ts', 'export const x = 1;\n');
  expect(staleReason(engine, repo)).toBeNull();
});

it.each([
  [
    'an engine source changed',
    () => put(repo, 'src-shared/cpp/bineye/core/rope.cpp', 'int rope() { return 2; }\n'),
  ],
  [
    'an engine source added',
    () => put(repo, 'src-shared/cpp/bitsmixer/session/doc.cpp', '// docCreate\n'),
  ],
  ['an engine source removed', () => fs.rmSync(path.join(repo, 'src-shared/cpp/CMakeLists.txt'))],
  ['an op added', () => put(repo, 'src-shared/ops/bytes/xor/op.json', '{"id":"xor"}\n')],
  [
    'a format description changed',
    () => put(repo, 'src-shared/formats/tar.bmf', 'format "tar" { version 1; endian le; }\n'),
  ],
  [
    'a format description added',
    () => put(repo, 'src-shared/formats/zip.bmf', 'format "zip" { version 1; }\n'),
  ],
  ["a library's version changed", () => put(repo, 'vcpkg.json', '{"overrides":[]}\n')],
  ['the generator changed', () => put(repo, 'scripts/bitsmixer/lib/ops.mjs', '// ops 2\n')],
  [
    'a file renamed',
    () => {
      fs.renameSync(
        path.join(repo, 'src-shared/ops/bytes/reverse/op.json'),
        path.join(repo, 'src-shared/ops/bytes/reverse/op2.json')
      );
    },
  ],
])('says the engine is stale when %s after its build', (_, change) => {
  writeStamp(engine, sourcesHash(repo));
  change();
  expect(staleReason(engine, repo)).toBe('the engine sources changed since it was built');
});

it('says the engine is stale when its .wasm or glue was replaced after the stamp', () => {
  writeStamp(engine, sourcesHash(repo));
  put(engine, 'bm-engine-worker.wasm', 'another wasm');
  expect(staleReason(engine, repo)).toMatch(/bm-engine-worker\.wasm isn't the one the build made/);
  writeStamp(engine, sourcesHash(repo));
  put(engine, 'bm-engine-worker.mjs', 'another glue');
  expect(staleReason(engine, repo)).toMatch(/bm-engine-worker\.mjs isn't the one the build made/);
});

it('says a stamp from an engine build that started before a change is stale', () => {
  // build-engine.mjs hashes before the build: a source saved during the build isn't in it
  const before = sourcesHash(repo);
  put(repo, 'src-shared/cpp/bineye/core/rope.cpp', 'int rope() { return 3; }\n');
  writeStamp(engine, before);
  expect(staleReason(engine, repo)).not.toBeNull();
});

it('hashes a checkout with CRLF line endings as one with LF', () => {
  const lf = sourcesHash(repo);
  put(repo, 'src-shared/cpp/bineye/core/rope.cpp', 'int rope() { return 1; }\r\n');
  expect(sourcesHash(repo)).toBe(lf);
});

it('refuses a stamp it can not read', () => {
  fs.writeFileSync(path.join(engine, STAMP_FILE), '{"version":2}');
  expect(staleReason(engine, repo)).toMatch(/isn't one this build knows/);
  fs.writeFileSync(path.join(engine, STAMP_FILE), 'not json');
  expect(staleReason(engine, repo)).toMatch(/is missing or unreadable/);
});

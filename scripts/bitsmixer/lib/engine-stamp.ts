// The WebAssembly engine's stamp: which sources an engine build was made from. build-engine.mjs
// writes it next to the glue and the .wasm after a WebAssembly build of bm-engine-worker; the
// Vite plugin (vite-plugin-bitsmixer.mjs) checks it before a build ships that engine, and stops
// when the engine isn't built from the current sources (docs/en/architecture/bitsmixer/WEB.md).
// Plain TypeScript without non-erasable syntax, so Node runs it directly (type stripping) and
// jest tests it. Dependency-free: build-engine.mjs runs before any npm install.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The stamp's file, in the engine's build folder */
export const STAMP_FILE = 'bm-engine-worker.stamp.json';
export const GLUE_FILE = 'bm-engine-worker.mjs';
export const WASM_FILE = 'bm-engine-worker.wasm';

/**
 * The engine's sources, relative to the repo, every file in these folders but the Markdown pages,
 * which no build reads: the engine, the ops, and the format descriptions, whose texts are embedded
 * in it
 */
export const SOURCE_DIRS = ['src-shared/cpp', 'src-shared/ops', 'src-shared/formats'];
/** The generators' shared modules (its .mjs files; CMake's BM_GENERATOR glob lists the same) */
export const GENERATOR_DIR = 'scripts/bitsmixer/lib';
/**
 * The single files that go into it: the generators CMake runs during the build (the op table's and
 * the descriptions') with the page's modules they import, and vcpkg's manifest and baseline, which
 * say the libraries it's linked with
 */
export const SOURCE_FILES = [
  'scripts/bitsmixer/gen-formats.mjs',
  'scripts/bitsmixer/gen-op-table.mjs',
  'scripts/utils/repo.mjs',
  'src-shared/typescript/format/common/int-value.ts',
  'src-shared/typescript/tools/bitsmixer/op-folders.ts',
  'vcpkg-configuration.json',
  'vcpkg.json',
];

export interface EngineStamp {
  version: 1;
  /** The sources' hash (sourcesHash) when the build started */
  sources: string;
  /** The glue's and the .wasm's SHA-256 when the build ended */
  glue: string;
  wasm: string;
}

function walk(dir: string, rel: string, out: string[]) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(path.join(dir, e.name), r, out);
    else if (e.isFile() && !e.name.endsWith('.md')) out.push(r);
  }
}

/** The engine's source files, relative to `repo` with forward slashes, sorted */
export function sourceFiles(repo: string): string[] {
  const files: string[] = [];
  for (const d of SOURCE_DIRS) {
    if (fs.existsSync(path.join(repo, d))) walk(path.join(repo, d), d, files);
  }
  const gen = path.join(repo, GENERATOR_DIR);
  if (fs.existsSync(gen)) {
    for (const name of fs.readdirSync(gen)) {
      if (name.endsWith('.mjs')) files.push(`${GENERATOR_DIR}/${name}`);
    }
  }
  files.push(...SOURCE_FILES.filter(f => fs.existsSync(path.join(repo, f))));
  return files.sort();
}

/**
 * One hash of the engine's sources: each file's path and content. CRLF reads as LF, so a checkout
 * with other line endings (Git's autocrlf) hashes the same
 */
export function sourcesHash(repo: string): string {
  const h = createHash('sha256');
  for (const f of sourceFiles(repo)) {
    const bytes = fs.readFileSync(path.join(repo, f));
    h.update(f);
    h.update('\0');
    h.update(bytes.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    h.update('\0');
  }
  return h.digest('hex');
}

function fileHash(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Writes the stamp of the engine in `dir`, built from sources whose hash was `sources` */
export function writeStamp(dir: string, sources: string): EngineStamp {
  const stamp: EngineStamp = {
    version: 1,
    sources,
    glue: fileHash(path.join(dir, GLUE_FILE)),
    wasm: fileHash(path.join(dir, WASM_FILE)),
  };
  fs.writeFileSync(path.join(dir, STAMP_FILE), JSON.stringify(stamp, null, 2) + '\n');
  return stamp;
}

/** null when the engine in `dir` is built from `repo`'s current sources, else why it isn't */
export function staleReason(dir: string, repo: string): string | null {
  let stamp: Partial<EngineStamp>;
  try {
    stamp = JSON.parse(fs.readFileSync(path.join(dir, STAMP_FILE), 'utf8'));
  } catch {
    return `its ${STAMP_FILE} is missing or unreadable (built before the stamp existed, or not by build-engine.mjs)`;
  }
  if (stamp.version !== 1) return `its ${STAMP_FILE} isn't one this build knows`;
  if (stamp.sources !== sourcesHash(repo)) {
    return 'the engine sources changed since it was built';
  }
  if (stamp.glue !== fileHash(path.join(dir, GLUE_FILE))) {
    return `its ${GLUE_FILE} isn't the one the build made`;
  }
  if (stamp.wasm !== fileHash(path.join(dir, WASM_FILE))) {
    return `its ${WASM_FILE} isn't the one the build made`;
  }
  return null;
}

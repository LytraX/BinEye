#!/usr/bin/env node
// Builds BitsMixer's web self-test (docs/en/architecture/bitsmixer/WEB.md, "The self-test") into a
// folder of its own, never into dist/: nothing of the engine ships to users yet (task 109).
//
//   node scripts/bitsmixer/build-web-selftest.mjs --out <dir> --build <wasm build dir>
//        [--emsdk <emsdk> --vcpkg <vcpkg>]   (builds the engine's worker target if it's missing)
//
// The folder:
//   index.html         the page (src-shared/typescript/tools/bitsmixer/web/selftest.html)
//   selftest.js        the page's script: the shared self-test, the client, the worker transport
//   engine-worker.js   the worker, one file (VS Code makes it a blob: worker, which can't import)
//   bm-engine.mjs      the engine's Emscripten glue (bm-engine-worker.mjs of the build)
//   bm-engine.wasm     the engine
//   sizes.json         each file's size, raw and gzipped
//
// The TypeScript is bundled with Vite's own build API (the app's dependency), with no config file.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { REPO } from './lib/ops.mjs';
import { log, parseArgs, run } from './lib/toolchain.mjs';

const a = parseArgs();
if (!a.out || !a.build) {
  console.error('usage: build-web-selftest.mjs --out <dir> --build <wasm build dir>');
  process.exit(2);
}
const out = path.resolve(a.out);
const build = path.resolve(a.build);
const WEB = path.join(REPO, 'src-shared', 'typescript', 'tools', 'bitsmixer', 'web');
const dist = path.resolve(REPO, 'dist');
if (out === dist || out.startsWith(dist + path.sep)) {
  console.error('build-web-selftest: never into dist/ (the app embeds it)');
  process.exit(2);
}

const glue = path.join(build, 'bm-engine-worker.mjs');
if (!fs.existsSync(glue) || a.rebuild) {
  if (!a.emsdk || !a.vcpkg) {
    console.error(`build-web-selftest: no ${glue}; pass --emsdk and --vcpkg to build it`);
    process.exit(2);
  }
  const status = run(
    process.execPath,
    [
      path.join(REPO, 'scripts', 'bitsmixer', 'build-engine.mjs'),
      '--build',
      build,
      '--wasm',
      '--emsdk',
      a.emsdk,
      '--vcpkg',
      a.vcpkg,
      '--target',
      'bm-engine-worker',
    ],
    { env: process.env, timeoutMin: 60 }
  );
  if (status !== 0) process.exit(status ?? 1);
}

fs.mkdirSync(out, { recursive: true });
const { build: viteBuild } = await import('vite');

async function bundle(entry, fileName) {
  await viteBuild({
    configFile: false,
    root: REPO,
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: out,
      emptyOutDir: false,
      target: 'es2022',
      minify: 'esbuild',
      sourcemap: false,
      reportCompressedSize: false,
      lib: { entry, formats: ['es'], fileName: () => fileName },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
}

const t0 = Date.now();
await bundle(path.join(WEB, 'engine-worker.ts'), 'engine-worker.js');
await bundle(path.join(WEB, 'selftest-page.ts'), 'selftest.js');
fs.copyFileSync(path.join(WEB, 'selftest.html'), path.join(out, 'index.html'));
fs.copyFileSync(glue, path.join(out, 'bm-engine.mjs'));
fs.copyFileSync(path.join(build, 'bm-engine-worker.wasm'), path.join(out, 'bm-engine.wasm'));

const sizes = {};
for (const name of ['bm-engine.wasm', 'bm-engine.mjs', 'engine-worker.js', 'selftest.js']) {
  const bytes = fs.readFileSync(path.join(out, name));
  sizes[name] = { bytes: bytes.length, gzip9: zlib.gzipSync(bytes, { level: 9 }).length };
}
fs.writeFileSync(path.join(out, 'sizes.json'), JSON.stringify(sizes, null, 2) + '\n');
for (const [name, s] of Object.entries(sizes)) {
  log(`${name}: ${(s.bytes / 1024).toFixed(1)} KB, ${(s.gzip9 / 1024).toFixed(1)} KB gzipped`);
}
log(`built into ${out} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

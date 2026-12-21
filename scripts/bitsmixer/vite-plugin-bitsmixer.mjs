// BitsMixer's part of the app's build (docs/en/architecture/bitsmixer/UI.md, "The build"): two
// virtual modules the app imports.
//
// - `virtual:bitsmixer-ops`: every op's spec (op.json) and every text (the ops' and the built-in
//   chains' texts.en.json and the engine's own texts, as one tree: op-texts.ts), read from
//   src-shared/ops/ at build time. A new
//   op needs no UI code: its folder is enough. The dev server reads the folders again at the next
//   page load when one is added or removed (lib/ops-watch.ts).
// - `virtual:bitsmixer-engine`: the URLs of the engine's web worker (bundled by Vite from
//   src-shared/typescript/tools/bitsmixer/web/engine-worker.ts), its Emscripten glue and its .wasm, which
//   the build copies into dist/ as hashed assets (the service worker precaches them). The glue and
//   the .wasm come from the WebAssembly build of the engine (build-engine.mjs --wasm --target
//   bm-engine-worker), in BINEYE_BM_WASM (default build/bm-wasm). Without them the module gives
//   null and BitsMixer on the web says the engine isn't in this build; the desktop app runs its
//   own engine process and never uses them. The VS Code build carries them too: its
//   BitsMixer editor runs the same worker in the webview. With BINEYE_NEED_ENGINE=1 a build stops
//   without them: what is released on the web and for VS Code (build.yml). A build stops when the
//   engine there isn't built from the current engine sources (its stamp, lib/engine-stamp.ts). The
//   dev server reloads the page when the engine is rebuilt, and says when its sources change
//   (lib/engine-watch.ts).
import fs from 'node:fs';
import path from 'node:path';
import {
  GENERATOR_DIR,
  SOURCE_DIRS,
  SOURCE_FILES,
  STAMP_FILE,
  staleReason,
} from './lib/engine-stamp.ts';
import { watchEngine } from './lib/engine-watch.ts';
import { watchOps } from './lib/ops-watch.ts';
import { isPlainStylesheet, reachesBitsMixer } from './lib/hot-reload.ts';
import { loadChains, loadEngineTexts, loadOps, REPO } from './lib/ops.mjs';
import { buildOpTexts } from '../../src-shared/typescript/tools/bitsmixer/op-texts.ts';

const OPS_ID = 'virtual:bitsmixer-ops';
const ENGINE_ID = 'virtual:bitsmixer-engine';
const OPS_DIR = path.join(REPO, 'src-shared', 'ops');
const WORKER = path.join(
  REPO,
  'src-shared',
  'typescript',
  'tools',
  'bitsmixer',
  'web',
  'engine-worker.ts'
);

const slash = p => p.split(path.sep).join('/');

/** The engine's glue and .wasm in the WebAssembly build folder, or null when it isn't built */
export function engineBuild(env = process.env) {
  const dir = path.resolve(REPO, env.BINEYE_BM_WASM || 'build/bm-wasm');
  const glue = path.join(dir, 'bm-engine-worker.mjs');
  const wasm = path.join(dir, 'bm-engine-worker.wasm');
  return fs.existsSync(glue) && fs.existsSync(wasm) ? { dir, glue, wasm } : null;
}

/**
 * The ops module's source: the specs sorted by id, the ops' folders, and the texts' tree (the
 * chains' too)
 */
export function opsModuleSource() {
  const ops = loadOps(OPS_DIR);
  const specs = ops.map(o => o.spec).sort((a, b) => a.id.localeCompare(b.id));
  const texts = buildOpTexts(
    ops.map(o => ({ id: o.spec.id, texts: o.texts })),
    loadEngineTexts(OPS_DIR),
    loadChains(OPS_DIR).map(c => ({ id: c.chain.id, texts: c.texts }))
  );
  return [
    `export const opSpecs = ${JSON.stringify(specs)};`,
    `export const opFolders = ${JSON.stringify(Object.fromEntries(ops.map(o => [o.spec.id, o.rel])))};`,
    `export const bitsmixerTexts = ${JSON.stringify(texts)};`,
    '',
  ].join('\n');
}

/**
 * Why the engine in `built` can't ship (it isn't built from the current engine sources: its stamp,
 * lib/engine-stamp.ts), with how to rebuild it; null when it can
 */
export function staleEngineMessage(built, repo = REPO) {
  const reason = staleReason(built.dir, repo);
  if (!reason) return null;
  const dir = slash(path.relative(repo, built.dir)) || '.';
  return [
    `BitsMixer: the WebAssembly engine in ${dir} isn't built from the current engine sources ` +
      `(src-shared/cpp/, src-shared/ops/, src-shared/formats/, their generators, vcpkg's manifest): ${reason}.`,
    'A build that shipped it would fail in BitsMixer (an unknown command, a missing op). Rebuild it:',
    `  node scripts/bitsmixer/build-engine.mjs --build ${dir} --wasm --target bm-engine-worker`,
    '  (Emscripten in EMSDK, vcpkg in VCPKG_ROOT), or point BINEYE_BM_WASM at an engine built from',
    '  these sources.',
  ].join('\n');
}

const NO_ENGINE =
  'BitsMixer: no WebAssembly engine in BINEYE_BM_WASM (default build/bm-wasm), and ' +
  'BINEYE_NEED_ENGINE asks for one: BitsMixer would run nothing. Build it with ' +
  'scripts/bitsmixer/build-engine.mjs --wasm --target bm-engine-worker';

/** @param {{ vscode: boolean }} options */
export function bitsmixer({ vscode }) {
  let warned = false;
  let building = false;
  return {
    name: 'bineye-bitsmixer',
    configResolved(config) {
      building = config.command === 'build';
    },
    // The dev server follows the engine: a rebuild reloads the page with it, a change to its
    // sources says it's stale (lib/engine-watch.ts)
    configureServer(server) {
      const dir = path.resolve(REPO, process.env.BINEYE_BM_WASM || 'build/bm-wasm');
      const built = engineBuild();
      watchEngine(
        {
          watcher: server.watcher,
          reload: () => server.ws.send({ type: 'full-reload' }),
          info: m => server.config.logger.info(m, { timestamp: true }),
          warn: m => server.config.logger.warn(m, { timestamp: true }),
        },
        {
          stamp: path.join(dir, STAMP_FILE),
          sourceDirs: [...SOURCE_DIRS, GENERATOR_DIR].map(d => path.join(REPO, d)),
          sourceFiles: SOURCE_FILES.map(f => path.join(REPO, f)),
          staleAtStart: built !== null && staleEngineMessage(built) !== null,
          check: () => {
            const now = engineBuild();
            return now
              ? staleEngineMessage(now)
              : `BitsMixer: no WebAssembly engine in ${slash(path.relative(REPO, dir))}`;
          },
          invalidate: () => {
            warned = false;
            for (const graph of [server.moduleGraph, server.environments?.client?.moduleGraph]) {
              const mod = graph?.getModuleById('\0' + ENGINE_ID);
              if (mod) graph.invalidateModule(mod);
            }
          },
        }
      );
      // An op folder added or removed (a pull): the ops module is read again at the next page load
      // (lib/ops-watch.ts; a change to an op's files already reloads it through addWatchFile)
      watchOps(
        {
          watcher: server.watcher,
          info: m => server.config.logger.info(m, { timestamp: true }),
        },
        {
          opsDir: OPS_DIR,
          invalidate: () => {
            for (const graph of [server.moduleGraph, server.environments?.client?.moduleGraph]) {
              const mod = graph?.getModuleById('\0' + OPS_ID);
              if (mod) graph.invalidateModule(mod);
            }
          },
        }
      );
    },
    // BitsMixer's modules are never hot-swapped (lib/hot-reload.ts): a change that
    // would run any of them again reloads the page, so a page never holds two documents
    handleHotUpdate({ file, modules, server }) {
      if (isPlainStylesheet(file) || !reachesBitsMixer(REPO, modules)) return;
      server.config.logger.info(
        `BitsMixer: ${slash(path.relative(REPO, file))} changed: the page reloads`,
        { timestamp: true }
      );
      server.ws.send({ type: 'full-reload' });
      return [];
    },
    // A build stops before it bundles anything when its engine is stale; the dev server only warns
    // (the engine is rebuilt while the C++ changes)
    buildStart() {
      const built = engineBuild();
      if (!built) {
        if (building && process.env.BINEYE_NEED_ENGINE === '1') this.error(NO_ENGINE);
        return;
      }
      const stale = staleEngineMessage(built);
      if (stale && building) this.error(stale);
      if (stale) this.warn(stale);
    },
    resolveId(id) {
      if (id === OPS_ID || id === ENGINE_ID) return '\0' + id;
      return null;
    },
    load(id) {
      if (id === '\0' + OPS_ID) {
        // Rebuilt when an op's files change (the dev server reloads the module)
        // The parameters several ops share too
        this.addWatchFile(path.join(OPS_DIR, 'shared-params.json'));
        for (const o of loadOps(OPS_DIR)) {
          this.addWatchFile(path.join(o.dir, 'op.json'));
          this.addWatchFile(path.join(o.dir, 'texts.en.json'));
        }
        return opsModuleSource();
      }
      if (id === '\0' + ENGINE_ID) {
        const built = engineBuild();
        if (!built) {
          if (!warned) {
            warned = true;
            this.warn(
              'BitsMixer: no WebAssembly engine in BINEYE_BM_WASM (default build/bm-wasm): the ' +
                `${vscode ? 'VS Code' : 'web'} build won't run BitsMixer. Build it with ` +
                'scripts/bitsmixer/build-engine.mjs --wasm --target bm-engine-worker'
            );
          }
          return 'export const engineAssets = null;\nexport const engineWasmKept = false;\n';
        }
        return [
          `import workerUrl from ${JSON.stringify(slash(WORKER) + '?worker&url')};`,
          `import glueUrl from ${JSON.stringify(slash(built.glue) + '?url')};`,
          `import wasmUrl from ${JSON.stringify(slash(built.wasm) + '?url')};`,
          'export const engineAssets = { workerUrl, glueUrl, wasmUrl };',
          // The web's build keeps its .wasm for offline use: its name is hashed
          // and its offline worker serves the app; not the dev server's, nor VS Code's
          `export const engineWasmKept = ${building && !vscode};`,
          '',
        ].join('\n');
      }
      return null;
    },
  };
}

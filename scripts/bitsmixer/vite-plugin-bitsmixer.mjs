// BitsMixer's part of the app's build (docs/en/architecture/bitsmixer/UI.md, "The build"): two
// virtual modules the app imports.
//
// - `virtual:bitsmixer-ops`: every op's spec (op.json) and every text (texts.en.json and the
//   engine's own texts, as one tree: op-texts.ts), read from src-shared/ops/ at build time. A new
//   op needs no UI code: its folder is enough.
// - `virtual:bitsmixer-engine`: the URLs of the engine's web worker (bundled by Vite from
//   src-shared/typescript/bitsmixer/web/engine-worker.ts), its Emscripten glue and its .wasm, which
//   the build copies into dist/ as hashed assets (the service worker precaches them). The glue and
//   the .wasm come from the WebAssembly build of the engine (build-engine.mjs --wasm --target
//   bm-engine-worker), in BINEYE_BM_WASM (default build/bm-wasm). Without them the module gives
//   null and BitsMixer on the web says the engine isn't in this build; the desktop app runs its
//   own engine process and never uses them. The VS Code build carries them too (task 113): its
//   BitsMixer editor runs the same worker in the webview.
import fs from 'node:fs';
import path from 'node:path';
import { loadEngineTexts, loadOps, REPO } from './lib/ops.mjs';
import { buildOpTexts } from '../../src-shared/typescript/bitsmixer/op-texts.ts';

const OPS_ID = 'virtual:bitsmixer-ops';
const ENGINE_ID = 'virtual:bitsmixer-engine';
const OPS_DIR = path.join(REPO, 'src-shared', 'ops');
const WORKER = path.join(REPO, 'src-shared', 'typescript', 'bitsmixer', 'web', 'engine-worker.ts');

const slash = p => p.split(path.sep).join('/');

/** The engine's glue and .wasm in the WebAssembly build folder, or null when it isn't built */
export function engineBuild(env = process.env) {
  const dir = path.resolve(REPO, env.BINEYE_BM_WASM || 'build/bm-wasm');
  const glue = path.join(dir, 'bm-engine-worker.mjs');
  const wasm = path.join(dir, 'bm-engine-worker.wasm');
  return fs.existsSync(glue) && fs.existsSync(wasm) ? { dir, glue, wasm } : null;
}

/** The ops module's source: the specs sorted by id, and the texts' tree */
export function opsModuleSource() {
  const ops = loadOps(OPS_DIR);
  const specs = ops.map(o => o.spec).sort((a, b) => a.id.localeCompare(b.id));
  const texts = buildOpTexts(
    ops.map(o => ({ id: o.spec.id, texts: o.texts })),
    loadEngineTexts(OPS_DIR)
  );
  return [
    `export const opSpecs = ${JSON.stringify(specs)};`,
    `export const bitsmixerTexts = ${JSON.stringify(texts)};`,
    '',
  ].join('\n');
}

/** @param {{ vscode: boolean }} options */
export function bitsmixer({ vscode }) {
  let warned = false;
  return {
    name: 'bineye-bitsmixer',
    resolveId(id) {
      if (id === OPS_ID || id === ENGINE_ID) return '\0' + id;
      return null;
    },
    load(id) {
      if (id === '\0' + OPS_ID) {
        // Rebuilt when an op's files change (the dev server reloads the module)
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
          return 'export const engineAssets = null;\n';
        }
        return [
          `import workerUrl from ${JSON.stringify(slash(WORKER) + '?worker&url')};`,
          `import glueUrl from ${JSON.stringify(slash(built.glue) + '?url')};`,
          `import wasmUrl from ${JSON.stringify(slash(built.wasm) + '?url')};`,
          'export const engineAssets = { workerUrl, glueUrl, wasmUrl };',
          '',
        ].join('\n');
      }
      return null;
    },
  };
}

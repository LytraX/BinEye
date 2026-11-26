// BitsMixer's virtual modules, made by scripts/bitsmixer/vite-plugin-bitsmixer.mjs at build time
// (and by scripts/jest/bitsmixer-*.ts under Jest)

declare module 'virtual:bitsmixer-ops' {
  import type { OpSpec } from '@shared/tools/bitsmixer/op-spec';
  import type { TextTree } from '@shared/tools/bitsmixer/op-texts';

  /** Every op's spec (src-shared/ops/<category>/<op>/op.json), sorted by id */
  export const opSpecs: OpSpec[];
  /** Every op's texts and the engine's own, as one tree (`ops.<id>`, `engine.errors`) */
  export const bitsmixerTexts: TextTree;
}

declare module 'virtual:bitsmixer-engine' {
  /**
   * The engine's web worker, its Emscripten glue and its .wasm, as URLs of the build's assets;
   * null when the build has no WebAssembly engine (the VS Code build, or a build without it)
   */
  export const engineAssets: { workerUrl: string; glueUrl: string; wasmUrl: string } | null;
  /**
   * Whether the page keeps the .wasm for offline use (task 148 fix 1; wasm-cache.ts): the web's
   * production build only (a hashed name, and the offline worker serves the app)
   */
  export const engineWasmKept: boolean;
}

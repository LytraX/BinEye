import type { Plugin } from 'vite';

/** The engine's glue and .wasm in the WebAssembly build folder, or null when it isn't built */
export function engineBuild(
  env?: Record<string, string | undefined>
): { dir: string; glue: string; wasm: string } | null;

/** The ops module's source: the specs sorted by id, and the texts' tree */
export function opsModuleSource(): string;

/** BitsMixer's virtual modules: the ops registry and the engine's assets */
export function bitsmixer(options: { vscode: boolean }): Plugin;

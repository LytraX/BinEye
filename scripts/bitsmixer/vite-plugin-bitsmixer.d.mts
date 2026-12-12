import type { Plugin } from 'vite';

/** The engine's glue and .wasm in the WebAssembly build folder, or null when it isn't built */
export function engineBuild(
  env?: Record<string, string | undefined>
): { dir: string; glue: string; wasm: string } | null;

/**
 * Why the engine in `built` can't ship (it isn't built from the current engine sources: its stamp,
 * lib/engine-stamp.ts), with how to rebuild it; null when it can
 */
export function staleEngineMessage(built: { dir: string }, repo?: string): string | null;

/** The ops module's source: the specs sorted by id, and the texts' tree */
export function opsModuleSource(): string;

/** BitsMixer's virtual modules: the ops registry and the engine's assets */
export function bitsmixer(options: { vscode: boolean }): Plugin;

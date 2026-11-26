/**
 * The engine's `.wasm` kept after every web start (task 148 fix 3; HOST.md, "Web and PWA"): a
 * start of any tool (Words, BitsMixer, the index), in a tab or the installed app, downloads it in
 * the background once the start is over, when this build's copy isn't kept yet, so every tool works
 * offline once BinEye has been opened online.
 *
 * - When: after the tool takes input (the start's `input-ready` mark), at an idle moment
 *   (`requestIdleCallback` with a timeout, so it always runs; a `setTimeout` where there's none).
 *   A page that never marks it (Settings, Help) runs it after {@link FALLBACK_MS}.
 * - Once per build: this build's copy kept means nothing is fetched. A download or keep already in
 *   flight in the page (BitsMixer's own start) is waited for first, so nothing is downloaded twice.
 * - The same checks and cache as BitsMixer's start (wasm-cache.ts): only WebAssembly is kept.
 * - A failure (offline, the server) is silent, and tried again at the next start.
 *
 * In the main bundle and small: it imports no BitsMixer code beyond the engine's asset URLs.
 */
import { engineAssets, engineWasmKept } from 'virtual:bitsmixer-engine';
import { loadMarked, onLoadMark } from '@utils/load-marks';
import { isCppBackend, isVSCode } from '@utils/system';
import { cachedWasm, isWasm, keepWasm, trackWasmWork, wasmWorkSettled } from './wasm-cache';

/** A start that never marks `input-ready` (a route that isn't a tool) runs it after this */
export const FALLBACK_MS = 15000;
/** The idle callback's timeout: it runs by then even on a busy page */
export const IDLE_TIMEOUT_MS = 5000;

/**
 * Whether this page keeps the .wasm: the web's production build (`engineWasmKept`) in a browser
 * with service workers, never the desktop (it serves the same build, and runs a native engine) or
 * VS Code. Without the offline worker the page doesn't start offline, so a copy would buy nothing;
 * the dev server's .wasm has no hashed name, so a copy would go stale
 */
export function wasmKeptHere(): boolean {
  return (
    engineWasmKept &&
    !isCppBackend &&
    !isVSCode &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator
  );
}

export interface KeepEnv {
  url: string;
  cached(url: string): Promise<Response | null>;
  fetch(url: string): Promise<Response>;
  keep(url: string, bytes: ArrayBuffer): Promise<void>;
  /** Resolves once no download or keep of the .wasm is in flight in the page */
  settled(): Promise<void>;
  /** Marks this download and keep as in flight (BitsMixer's start then waits for it) */
  track?<T>(work: Promise<T>): Promise<T>;
}

export type KeepResult = 'kept-already' | 'kept' | 'failed';

/**
 * The rule: nothing when this build's .wasm is kept; else one download, kept when it's WebAssembly.
 * Never throws: a failure is tried again at the next start
 */
export async function keepWasmNow(env: KeepEnv): Promise<KeepResult> {
  try {
    await env.settled();
    if (await env.cached(env.url)) return 'kept-already';
    const work = (async (): Promise<KeepResult> => {
      const res = await env.fetch(env.url);
      if (!res.ok) return 'failed';
      const bytes = await res.arrayBuffer();
      if (!isWasm(bytes)) return 'failed';
      await env.keep(env.url, bytes);
      return 'kept';
    })();
    return await (env.track ? env.track(work) : work);
  } catch {
    return 'failed';
  }
}

/** Runs `fn` once the start is over (`input-ready`, else after FALLBACK_MS), at an idle moment */
export function afterStart(fn: () => void): void {
  let ran = false;
  const idle = () => {
    if (ran) return;
    ran = true;
    const ric = (globalThis as { requestIdleCallback?: typeof requestIdleCallback })
      .requestIdleCallback;
    if (ric) ric(fn, { timeout: IDLE_TIMEOUT_MS });
    else setTimeout(fn, 0);
  };
  if (loadMarked('input-ready')) {
    idle();
    return;
  }
  const off = onLoadMark(stage => {
    if (stage === 'input-ready') {
      off();
      idle();
    }
  });
  setTimeout(() => {
    off();
    idle();
  }, FALLBACK_MS);
}

/** Every web start (main.tsx): the .wasm kept in the background once the start is over */
export function keepWasmAfterStart(): void {
  if (!wasmKeptHere() || !engineAssets) return;
  const url = new URL(engineAssets.wasmUrl, location.href).href;
  afterStart(() => {
    void keepWasmNow({
      url,
      cached: u => cachedWasm(u),
      // Low priority: whatever the page asks for meanwhile goes first
      fetch: u => fetch(u, { priority: 'low' }),
      keep: (u, bytes) => keepWasm(u, bytes),
      settled: wasmWorkSettled,
      track: trackWasmWork,
    });
  });
}

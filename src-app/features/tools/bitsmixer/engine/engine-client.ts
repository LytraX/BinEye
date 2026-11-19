/**
 * The app's one BitsMixer client (HOST.md and WEB.md, "The client API"): started when BitsMixer
 * first needs the engine, never at the app's start, and never by Words.
 *
 * - The desktop app: the host's engine process, over the webview's route (createDesktopTransport).
 * - The web: the engine in WebAssembly in a worker (WorkerTransport), from the build's assets
 *   (`virtual:bitsmixer-engine`). A build without them has no engine: `unavailable`.
 *
 * The engine restarting (a crash, a trap) is the client's to hide: it replays the graph at the
 * next call (HOST.md, "A restart"). The sheet re-asks what it was waiting for.
 */
import { engineAssets } from 'virtual:bitsmixer-engine';
import { BmClient } from '@shared/bitsmixer/client/client';
import { BmError } from '@shared/bitsmixer/client/errors';
import { createDesktopTransport, hasDesktopHost } from '@shared/bitsmixer/client/desktop';
import type { BmTransport } from '@shared/bitsmixer/client/types';
import { WorkerTransport } from '@shared/bitsmixer/web/transport';
import { isVSCode } from '@utils/system';

/** Where the engine runs: the desktop's process or the web's worker */
export type EngineHost = 'desktop' | 'web';

let started: Promise<BmClient> | null = null;
let transport: BmTransport | null = null;

export function engineHost(): EngineHost {
  return hasDesktopHost(globalThis) ? 'desktop' : 'web';
}

/** The page can run several threads in WebAssembly (it never does yet: WEB.md, "One thread") */
export function webMultiThreaded(): boolean {
  return false;
}

async function createTransport(): Promise<BmTransport> {
  if (hasDesktopHost(globalThis)) return createDesktopTransport(globalThis);
  if (!engineAssets) {
    throw new BmError('unavailable', 'this build has no WebAssembly engine');
  }
  const assets = engineAssets;
  const absolute = (url: string) => new URL(url, location.href).href;
  if (isVSCode) {
    // A webview's worker can't come from its resource origin (another origin than its page), and a
    // blob: worker's own fetches don't reach the resource origin either: the worker and its glue
    // are fetched here and made blob: URLs, and the .wasm goes in `hello` (WEB.md, "VS Code")
    const blobOf = async (url: string): Promise<string> => {
      const res = await fetch(absolute(url));
      if (!res.ok) throw new BmError('unavailable', `the engine's ${url}: HTTP ${res.status}`);
      return URL.createObjectURL(new Blob([await res.text()], { type: 'text/javascript' }));
    };
    const [worker, glue] = await Promise.all([blobOf(assets.workerUrl), blobOf(assets.glueUrl)]);
    return new WorkerTransport({
      createWorker: () => new Worker(worker, { type: 'module' }),
      glue,
      wasm: async () => {
        const res = await fetch(absolute(assets.wasmUrl));
        if (!res.ok) throw new BmError('unavailable', `the engine's .wasm: HTTP ${res.status}`);
        return res.arrayBuffer();
      },
    });
  }
  return new WorkerTransport({
    createWorker: () => new Worker(absolute(assets.workerUrl), { type: 'module' }),
    glue: absolute(assets.glueUrl),
    wasm: async () => {
      const res = await fetch(absolute(assets.wasmUrl));
      if (!res.ok) throw new BmError('unavailable', `the engine's .wasm: HTTP ${res.status}`);
      return res.arrayBuffer();
    },
  });
}

/** The client, started at the first call */
export function engineClient(): Promise<BmClient> {
  if (!started) {
    started = createTransport().then(
      t => {
        transport = t;
        return new BmClient(t);
      },
      error => {
        // A failed start is tried again at the next call (a desktop host still starting)
        started = null;
        throw error;
      }
    );
  }
  return started;
}

/** The client if it has started, else null (nothing starts it) */
export async function startedClient(): Promise<BmClient | null> {
  return started ? started.catch(() => null) : null;
}

/** The transport (tests and the task's own checks: `terminate()` on the web) */
export function engineTransport(): BmTransport | null {
  return transport;
}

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
import { BmClient } from '@shared/tools/bitsmixer/client/client';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { createDesktopTransport, hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import type { BmTransport } from '@shared/tools/bitsmixer/client/types';
import { WorkerTransport } from '@shared/tools/bitsmixer/web/transport';
import { markLoad } from '@utils/load-marks';
import { reportWasmBytes } from '@ui/start-loader/start-bytes';
import { isVSCode } from '@utils/system';
import {
  cachedWasm,
  dropWasm,
  isWasm,
  keepWasm,
  offlineWithoutWasm,
  trackWasmWork,
  wasmWorkSettled,
} from './wasm-cache';
import { wasmKeptHere } from './wasm-background';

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

/** The .wasm's bytes, read as they come: the start's loader counts them */
async function readWasm(res: Response): Promise<ArrayBuffer> {
  const reader = res.body?.getReader();
  if (!reader) return res.arrayBuffer();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    n += value.byteLength;
    reportWasmBytes(n);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out.buffer;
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
        const bytes = await readWasm(res);
        if (!isWasm(bytes))
          throw new BmError('unavailable', "the engine's .wasm isn't WebAssembly");
        return bytes;
      },
    });
  }
  return new WorkerTransport({
    createWorker: () => new Worker(absolute(assets.workerUrl), { type: 'module' }),
    glue: absolute(assets.glueUrl),
    wasm: () => {
      // The bytes fetched early (prefetchEngine), else now
      const early = wasmEarly;
      wasmEarly = null;
      return early ?? fetchWasm(absolute(assets.wasmUrl));
    },
  });
}

/**
 * The web keeps the .wasm in its own cache where the offline worker is in use (wasmKeptHere: the
 * web's production build in a browser with service workers; never the desktop or VS Code)
 */
const keepsWasm = wasmKeptHere();

/** The reason of the `unavailable` error the page gets offline with no .wasm kept */
export const ENGINE_OFFLINE = 'offline';

/** Whether the engine is unavailable because the browser is offline and no .wasm is kept */
export function isEngineOffline(error: unknown): boolean {
  return (
    error instanceof BmError && error.code === 'unavailable' && error.reason === ENGINE_OFFLINE
  );
}

function fetchWasm(url: string): Promise<ArrayBuffer> {
  return keepsWasm ? keptOrFetched(url) : downloadWasm(url, false);
}

/**
 * The copy kept at an earlier start or by a start's background download:
 * no download, offline too. A background download in flight in this page is waited for first,
 * then read from the cache, so the page never downloads the .wasm twice
 */
async function keptOrFetched(url: string): Promise<ArrayBuffer> {
  await wasmWorkSettled();
  const kept = await cachedWasm(url);
  if (kept) {
    const bytes = await readWasm(kept).catch(() => null);
    if (bytes && isWasm(bytes)) {
      markLoad('wasm-fetched', { bytes: bytes.byteLength, from: 'cache' });
      return bytes;
    }
    await dropWasm(url);
  }
  return trackWasmWork(downloadWasm(url, true));
}

async function downloadWasm(url: string, keep: boolean): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (error) {
    // Offline with nothing kept: BitsMixer needs one start online first, and the loader says so
    if (keep && (await offlineWithoutWasm(url))) {
      throw new BmError('unavailable', "the engine's .wasm: offline, and no copy is kept", {
        reason: ENGINE_OFFLINE,
      });
    }
    throw error;
  }
  if (!res.ok) throw new BmError('unavailable', `the engine's .wasm: HTTP ${res.status}`);
  const bytes = await readWasm(res);
  // The web's server (vite preview, the site's .htaccess) answers a missing file with the app's
  // page: the worker would fail to compile it, and start again, and again
  if (!isWasm(bytes)) {
    throw new BmError(
      'unavailable',
      `the engine's .wasm isn't WebAssembly (${res.headers.get('Content-Type') ?? 'no type'})`
    );
  }
  markLoad('wasm-fetched', { bytes: bytes.byteLength, from: 'network' });
  if (keep) void trackWasmWork(keepWasm(url, bytes));
  return bytes;
}

let wasmEarly: Promise<ArrayBuffer> | null = null;

/**
 * The web: the engine's .wasm fetched as BitsMixer's chunk is evaluated, while React renders the
 * tool and the document starts; the worker's start takes these bytes. Not the desktop
 * (its engine is a process) nor VS Code (its worker's start fetches it)
 */
export function prefetchEngine(): void {
  if (wasmEarly || started || !engineAssets || isVSCode || hasDesktopHost(globalThis)) return;
  const early = fetchWasm(new URL(engineAssets.wasmUrl, location.href).href);
  wasmEarly = early;
  // A failure: the worker's start fetches it again, and says why if it fails again
  early.catch(() => {
    if (wasmEarly === early) wasmEarly = null;
  });
}

/** The client, started at the first call */
export function engineClient(): Promise<BmClient> {
  if (!started) {
    markLoad('engine-start');
    started = createTransport().then(
      t => {
        transport = t;
        const client = new BmClient(t, { waitsAfterStops: true });
        // The start's measure (LOADING.md): the first engine that answered its hello
        const off = client.on(e => {
          if (e.type === 'engine-started') {
            // The web's worker says how long its own steps took (the module: the wasm's compile
            // and instantiate)
            const ms =
              t instanceof WorkerTransport ? (t.lastHello.ms as Record<string, number>) : {};
            markLoad('engine-ready', {
              startMs: e.startMs,
              ...Object.fromEntries(Object.entries(ms ?? {}).map(([k, v]) => [`worker.${k}`, v])),
            });
            off();
          }
        });
        // A host that kept its engine across this page's reload says it runs: the page's start
        // ends as when it starts one
        void t
          .runningEngine?.()
          .then(engine => {
            if (engine) client.noteRunning(engine);
          })
          .catch(() => undefined);
        return client;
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

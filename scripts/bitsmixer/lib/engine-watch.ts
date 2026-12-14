/**
 * The dev server's watch on BitsMixer's WebAssembly engine (vite-plugin-bitsmixer.mjs's
 * `configureServer`; docs/en/architecture/bitsmixer/UI.md, "The build"):
 * - **the engine rebuilt:** build-engine.mjs writes the stamp last, after the glue and the .wasm,
 *   so a change to the stamp is a finished build. The engine module is invalidated (an engine that
 *   wasn't there at start is found now), the stamp checked again, and the page reloaded;
 * - **the engine's sources changed** (engine-stamp.ts's lists: src-shared/cpp/, src-shared/ops/,
 *   src-shared/formats/, the generators, vcpkg's manifest): the server says once that the engine is now stale, and how to rebuild it. It never rebuilds it
 *   itself: that takes Emscripten and a while, and a half-edited file shouldn't start a build.
 *
 * Plain TypeScript with erasable syntax only, so Node runs it directly (as engine-stamp.ts).
 */
import path from 'node:path';

/** What the watch needs of the dev server */
export interface EngineWatchServer {
  watcher: {
    add(paths: string | readonly string[]): unknown;
    on(event: 'add' | 'change' | 'unlink', listener: (file: string) => void): unknown;
  };
  /** Reloads the page */
  reload(): void;
  info(message: string): void;
  warn(message: string): void;
}

export interface EngineWatchOptions {
  /** The engine's stamp file (engine-stamp.ts's STAMP_FILE in its build folder), built or not */
  stamp: string;
  /** The folders of the engine's sources (engine-stamp.ts's SOURCE_DIRS and GENERATOR_DIR) */
  sourceDirs: readonly string[];
  /** Single source files (engine-stamp.ts's SOURCE_FILES) */
  sourceFiles: readonly string[];
  /** Why the engine can't be used as it is, with how to rebuild it; null when it's current */
  check: () => string | null;
  /** Drops the engine module, so the next load reads the build folder again */
  invalidate: () => void;
  /** The server already said at start that the engine is stale (it's not said again) */
  staleAtStart?: boolean;
  /** Events closer than this are one (a save writes a file more than once); default 300 ms */
  delayMs?: number;
}

const norm = (p: string) =>
  process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);

/** Starts the watch; returns a function that stops its pending timers (for tests) */
export function watchEngine(server: EngineWatchServer, options: EngineWatchOptions): () => void {
  const { stamp, sourceDirs, sourceFiles, check, invalidate } = options;
  const { staleAtStart = false, delayMs = 300 } = options;
  server.watcher.add([stamp, ...sourceDirs, ...sourceFiles]);

  const stampKey = norm(stamp);
  const fileKeys = sourceFiles.map(norm);
  const dirKeys = sourceDirs.map(d => norm(d) + path.sep);
  // A stale engine is said once, until the engine changes
  let staleSaid = staleAtStart;
  let engineTimer: ReturnType<typeof setTimeout> | null = null;
  let sourcesTimer: ReturnType<typeof setTimeout> | null = null;

  const engineChanged = () => {
    engineTimer = null;
    invalidate();
    const stale = check();
    staleSaid = stale !== null;
    if (stale) server.warn(stale);
    else server.info('BitsMixer: the WebAssembly engine was rebuilt; reloading the page');
    server.reload();
  };
  const sourcesChanged = () => {
    sourcesTimer = null;
    if (staleSaid) return;
    const stale = check();
    if (stale) {
      staleSaid = true;
      server.warn(stale);
    }
  };

  const onFile = (file: string) => {
    const key = norm(file);
    if (key === stampKey) {
      if (engineTimer) clearTimeout(engineTimer);
      engineTimer = setTimeout(engineChanged, delayMs);
    } else if (fileKeys.includes(key) || dirKeys.some(d => key.startsWith(d))) {
      if (sourcesTimer) clearTimeout(sourcesTimer);
      sourcesTimer = setTimeout(sourcesChanged, delayMs);
    }
  };
  server.watcher.on('add', onFile);
  server.watcher.on('change', onFile);
  server.watcher.on('unlink', onFile);

  return () => {
    if (engineTimer) clearTimeout(engineTimer);
    if (sourcesTimer) clearTimeout(sourcesTimer);
  };
}

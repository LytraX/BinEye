/**
 * The dev server's watch on BitsMixer's ops (vite-plugin-bitsmixer.mjs's `configureServer`; task
 * 120 fix 1): `virtual:bitsmixer-ops` is built from the op folders there are when it loads, and a
 * change to one of their files reloads it (`addWatchFile`). An op folder added or removed (a pull
 * that brings a new category) isn't one of those files, so this watches `src-shared/ops/` for an
 * `op.json` or a `texts.en.json` added or removed, and drops the module: the next page load reads
 * the folders again. Nothing reloads the page by itself (a pull writes many files).
 *
 * Plain TypeScript with erasable syntax only, so Node runs it directly (as engine-watch.ts).
 */
import path from 'node:path';

/** What the watch needs of the dev server */
export interface OpsWatchServer {
  watcher: {
    add(paths: string | readonly string[]): unknown;
    on(event: 'add' | 'unlink', listener: (file: string) => void): unknown;
    off?(event: 'add' | 'unlink', listener: (file: string) => void): unknown;
  };
  info(message: string): void;
}

export interface OpsWatchOptions {
  /** src-shared/ops */
  opsDir: string;
  /** Drops the ops module, so the next load reads the op folders again */
  invalidate: () => void;
  /** Events closer than this are one (a pull adds many files); default 300 ms */
  settleMs?: number;
}

/** The files of an op folder that make the ops module: its spec and its texts */
const OP_FILES = new Set(['op.json', 'texts.en.json']);

/** The parameters several ops share, at the ops' root (task 140 fix 1) */
const SHARED_PARAMS = 'shared-params.json';

/** Whether `file` is an op's spec or texts, or the shared parameters, under `opsDir` */
export function isOpFile(opsDir: string, file: string): boolean {
  const rel = path.relative(opsDir, path.resolve(file));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  if (rel === SHARED_PARAMS) return true;
  return OP_FILES.has(path.basename(rel)) && rel.split(path.sep).length > 1;
}

/** Starts the watch; returns its stop */
export function watchOps(server: OpsWatchServer, options: OpsWatchOptions): () => void {
  const { opsDir, invalidate, settleMs = 300 } = options;
  server.watcher.add(opsDir);
  let timer: ReturnType<typeof setTimeout> | null = null;
  const changed: string[] = [];
  const onFile = (file: string) => {
    if (!isOpFile(opsDir, file)) return;
    changed.push(path.relative(opsDir, path.resolve(file)).split(path.sep).join('/'));
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      invalidate();
      server.info(
        `BitsMixer: the ops changed (${changed.splice(0).join(', ')}): reload the page to see them`
      );
    }, settleMs);
  };
  server.watcher.on('add', onFile);
  server.watcher.on('unlink', onFile);
  return () => {
    if (timer) clearTimeout(timer);
    server.watcher.off?.('add', onFile);
    server.watcher.off?.('unlink', onFile);
  };
}

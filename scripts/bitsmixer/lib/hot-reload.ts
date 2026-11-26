/**
 * BitsMixer's modules are never hot-swapped (task 141 fix 2; docs/en/architecture/bitsmixer/UI.md,
 * "The build"): a change the dev server would apply by a hot update that runs any of them again
 * reloads the page instead.
 *
 * Why: BitsMixer's state lives in module singletons (the sheet's stores, the sources' store, the
 * document, the engine's client). A hot update runs again only the modules between the changed
 * file and a React component, so the page ends up with two of some of them: a second document
 * beside the first, each with its own sheet stores, sharing the stores neither import chain
 * reached. The second one's start gives up what the page held (the host's `page` op), its restore
 * fails, and its empty sheet empties the shared sources' store; the first one, still subscribed,
 * then wrote its sheets with no sources into the working copy. A reload loses nothing (the working
 * copy has every change 300 ms after it).
 *
 * A stylesheet that isn't a CSS module is swapped in place as before: no script runs again.
 *
 * Plain TypeScript with erasable syntax only, so Node runs it directly (as engine-watch.ts).
 */
import path from 'node:path';

/** What the check needs of Vite's module graph nodes */
export interface HotModule {
  file: string | null;
  importers: Iterable<HotModule>;
}

/** The folders whose modules hold BitsMixer's state, or are run again with it */
export const BITSMIXER_DIRS = [
  'src-app/features/tools/bitsmixer',
  'src-shared/typescript/tools/bitsmixer',
] as const;

const norm = (p: string) => {
  const s = path.resolve(p).split(path.sep).join('/');
  return process.platform === 'win32' ? s.toLowerCase() : s;
};

/** A stylesheet Vite swaps without running a script: not a CSS module */
export function isPlainStylesheet(file: string): boolean {
  return /\.(css|scss|sass|less|styl)$/i.test(file) && !/\.module\.[a-z]+$/i.test(file);
}

/**
 * Whether a hot update of these modules would run any of BitsMixer's modules again: one of them,
 * or anything that imports one of them, directly or not, is in BitsMixer's folders
 */
export function reachesBitsMixer(
  repo: string,
  modules: Iterable<HotModule>,
  dirs: readonly string[] = BITSMIXER_DIRS
): boolean {
  const roots = dirs.map(d => norm(path.join(repo, d)) + '/');
  const seen = new Set<HotModule>();
  const queue = [...modules];
  while (queue.length) {
    const m = queue.pop() as HotModule;
    if (seen.has(m)) continue;
    seen.add(m);
    if (m.file) {
      const f = norm(m.file);
      if (roots.some(r => f.startsWith(r))) return true;
    }
    for (const i of m.importers) queue.push(i);
  }
  return false;
}

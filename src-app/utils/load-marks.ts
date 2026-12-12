/**
 * The app's start, as Performance marks (docs/en/architecture/LOADING.md): `bineye:<stage>` in the
 * page's own performance timeline. Nothing reads them but the loader and a measuring run's script
 * (CDP), and nothing sends them anywhere.
 */

/** The start's stages, in the order they usually come */
export type LoadStage =
  /** main.tsx's body: the main bundle evaluated */
  | 'main'
  /** React's first commit */
  | 'react-commit'
  /** BitsMixer's chunk evaluated */
  | 'bm-chunk'
  /** BitsMixer's op table and texts registered */
  | 'bm-ops'
  /** The engine asked for: the desktop's process or the web's worker */
  | 'engine-start'
  /** The web: the .wasm's bytes in the page */
  | 'wasm-fetched'
  /** The engine answered its hello */
  | 'engine-ready'
  /** The document's restore began, and ended (its sheet shown) */
  | 'doc-restore'
  | 'doc-restored'
  /** The tool's first frame with its document */
  | 'tool-painted'
  /** The first idle moment after it: the page takes input */
  | 'input-ready';

const PREFIX = 'bineye:';
const marked = new Set<LoadStage>();
const listeners = new Set<(stage: LoadStage) => void>();

/** Marks a stage once (the first time only: a later sheet's restore isn't the start) */
export function markLoad(stage: LoadStage, detail?: Record<string, number | string>): void {
  if (marked.has(stage)) return;
  marked.add(stage);
  try {
    performance.mark(PREFIX + stage, detail ? { detail } : undefined);
  } catch {
    // No performance timeline (an old engine): the start isn't measured
  }
  for (const l of [...listeners]) l(stage);
}

/** The stages marked so far */
export function loadMarks(): ReadonlySet<LoadStage> {
  return marked;
}

/** Called at each stage marked from now on (the start's loader) */
export function onLoadMark(listener: (stage: LoadStage) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The tests: a new start */
export function resetLoadMarks(): void {
  marked.clear();
}

/** Whether a stage was marked */
export function loadMarked(stage: LoadStage): boolean {
  return marked.has(stage);
}

/**
 * The tool's first frame with its document, then the first idle moment after it (the page takes
 * input): `tool-painted` after two frames (the one that draws and the one after it), `input-ready`
 * at the next idle callback, or after a second where there's none
 */
export function markToolPainted(): void {
  if (marked.has('tool-painted')) return;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      markLoad('tool-painted');
      const idle = (globalThis as { requestIdleCallback?: typeof requestIdleCallback })
        .requestIdleCallback;
      if (idle) idle(() => markLoad('input-ready'), { timeout: 1000 });
      else setTimeout(() => markLoad('input-ready'), 0);
    })
  );
}

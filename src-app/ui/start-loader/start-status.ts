/**
 * What the start's loader shows (UI.md, "The start's loader"; LOADING.md): the stage, in words,
 * from the start's own marks (`@utils/load-marks`), a progress only where there's a real measure,
 * and a failure in words. Kept in the main bundle and tiny: BitsMixer reports into it, Words and the
 * index only end it (their first frame), and nothing here imports a tool.
 *
 * - **Stages:** "Loading BinEye" until the tool's code is there (BitsMixer's chunk; Words and the
 *   index are in the main bundle), then BitsMixer's "Starting the engine" until its hello, then
 *   "Opening <document>" until the document is restored. The start ends at the tool's first frame.
 * - **Progress:** BitsMixer's steps, each weighted by part 1's medians (LOADING.md, "The loader's
 *   weights"); on the web the first of them is the bytes of BitsMixer's chunk and its `.wasm`
 *   against their sizes from the build. Words and the index have no measure: indeterminate.
 * - **When:** nothing for the first {@link SHOW_AFTER_MS} (a warm start never shows it), and once
 *   shown at least {@link MIN_SHOWN_MS}, so it doesn't blink.
 */
import { create } from 'zustand';
import type { Tool } from '@shared/domain/tools';
import { loadMarks, onLoadMark, type LoadStage } from '@utils/load-marks';

/**
 * Nothing is shown for this long after the HTML: a warm start ends before it. Measured (LOADING.md,
 * "The loader's numbers"): a warm Windows start paints its tool 290 to 650 ms after the HTML, the
 * Mac's 90 to 330 ms; a cold one 580 to 960 ms
 */
export const SHOW_AFTER_MS = 700;
/** A loader once shown stays at least this long */
export const MIN_SHOWN_MS = 300;

export type StartTool = Tool | 'index';
export type StartStage = 'app' | 'engine' | 'document';

/**
 * Each of BitsMixer's steps' share of the bar, in ms: the medians part 1 measured (LOADING.md, "The
 * loader's weights"). The web's download is its bytes; the desktop has no download worth a measure
 * (its page is on the machine)
 */
export const STEP_WEIGHTS = {
  // The web, BitsMixer with no document, cold on Fast 4G: the chunk's and the .wasm's download
  // (the main bundle evaluated to the .wasm in the page), the .wasm's compile and the worker's
  // hello, then the sheet (LOADING.md, "The web")
  web: { download: 6300, engine: 420, document: 140, paint: 60 },
  // Windows' Release, BitsMixer with 8 sheets, cold: React's commit to the engine asked for, the
  // engine's start, the restore, and the restored sheet to its first frame
  desktop: { chunk: 120, engine: 70, document: 140, paint: 145 },
} as const;

export interface StartBytes {
  done: number;
  total: number;
}

export interface StartFailure {
  /**
   * What failed: the engine's .wasm didn't arrive, the browser is offline and no .wasm is kept (the
   * web: BitsMixer needs one start online first), or the engine didn't start
   */
  kind: 'wasm' | 'offline' | 'engine';
}

interface StartState {
  /** The stages marked so far (a copy, so a mark re-renders) */
  marks: ReadonlySet<LoadStage>;
  /** The tool the start goes to, once the route says it */
  tool: StartTool | null;
  /** The document being opened, for "Opening <document>" */
  documentName: string | null;
  /** The web: the bytes of BitsMixer's chunk and .wasm, as they came */
  bytes: StartBytes | null;
  failure: StartFailure | null;
  setTool(tool: StartTool | null): void;
  setDocumentName(name: string | null): void;
  setBytes(bytes: StartBytes | null): void;
  fail(failure: StartFailure | null): void;
}

export const useStartStore = create<StartState>(set => ({
  marks: new Set(loadMarks()),
  tool: null,
  documentName: null,
  bytes: null,
  failure: null,
  setTool: tool => set({ tool }),
  setDocumentName: documentName => set({ documentName }),
  setBytes: bytes => set({ bytes }),
  fail: failure => set({ failure }),
}));

onLoadMark(() => useStartStore.setState({ marks: new Set(loadMarks()) }));

/**
 * BitsMixer's engine didn't start during the start (its runtime says so): the loader says what
 * failed, with Retry. After the start the sheet's own notice says it (engine-notice.tsx).
 * `offline`: the engine's client said the browser is offline with no .wasm kept
 */
export function reportStartFailure(message: string, offline = false): void {
  if (loadMarks().has('engine-ready')) return;
  useStartStore
    .getState()
    .fail({ kind: offline ? 'offline' : /\.wasm/i.test(message) ? 'wasm' : 'engine' });
}

/**
 * The start goes on over a page the server sent with its text (a page of the documentation): there is
 * something to read, so no loader shows over it, and the app's first page comes without its fade-in
 */
let overPage = false;

export function startOverPage(): void {
  overPage = true;
}

export const startsOverPage = () => overPage;

/**
 * Whether the start is over: the tool's first frame; BitsMixer's when its engine has answered too
 * (an empty sheet is drawn before the engine is there, and on a slow network its .wasm takes most of
 * the start). A route that isn't a tool (Settings, Help: a link to it on the web) is shown at React's
 * first commit
 */
export function startDone(marks: ReadonlySet<LoadStage>, tool?: StartTool | null): boolean {
  if (tool === null) return marks.has('react-commit');
  if (tool === 'bitsmixer') return marks.has('tool-painted') && marks.has('engine-ready');
  return marks.has('tool-painted');
}

/** The stage now, or null once the start is over */
export function startStage(
  marks: ReadonlySet<LoadStage>,
  tool: StartTool | null
): StartStage | null {
  if (startDone(marks, tool)) return null;
  if (tool !== 'bitsmixer' || !marks.has('bm-chunk')) return 'app';
  if (!marks.has('engine-ready')) return 'engine';
  return 'document';
}

/**
 * The bar's fraction (0 to 1), or null where there's no measure (indeterminate): BitsMixer's steps
 * done, weighted; on the web its download counted in bytes. Never 1 before the start is over
 */
export function startProgress(
  marks: ReadonlySet<LoadStage>,
  tool: StartTool | null,
  host: 'web' | 'desktop',
  bytes: StartBytes | null
): number | null {
  if (tool !== 'bitsmixer' || startDone(marks, tool)) return null;
  if (host === 'web') {
    // Without the build's sizes (the dev server) the download isn't measurable: no bar
    if (!bytes || bytes.total <= 0) return null;
    const w = STEP_WEIGHTS.web;
    const total = w.download + w.engine + w.document + w.paint;
    const done =
      w.download * Math.min(1, bytes.done / bytes.total) +
      (marks.has('engine-ready') ? w.engine : 0) +
      (marks.has('doc-restored') ? w.document : 0);
    return done / total;
  }
  const w = STEP_WEIGHTS.desktop;
  const total = w.chunk + w.engine + w.document + w.paint;
  const done =
    (marks.has('bm-chunk') ? w.chunk : 0) +
    (marks.has('engine-ready') ? w.engine : 0) +
    (marks.has('doc-restored') ? w.document : 0);
  return done / total;
}

/**
 * When the loader shows and goes (ms on the page's clock, `performance.now()`):
 * - it becomes visible at `origin + SHOW_AFTER_MS` (origin: when the HTML drew it);
 * - a start that ends before then never shows it;
 * - one that ends later keeps it until at least `visibleAt + MIN_SHOWN_MS`.
 */
export function loaderVisibleAt(origin: number): number {
  return origin + SHOW_AFTER_MS;
}

/** When the loader goes, for a start that ended at `doneAt` */
export function loaderHideAt(origin: number, doneAt: number): number {
  const visibleAt = loaderVisibleAt(origin);
  return doneAt < visibleAt ? doneAt : Math.max(doneAt, visibleAt + MIN_SHOWN_MS);
}

/**
 * When the HTML drew the first stage, on the page's clock: once its stylesheet came (the entry's CSS,
 * which has the loader's look and its delay), else the HTML's own end
 */
export function loaderOrigin(): number {
  try {
    const nav = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    const css = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).find(
      e => e.initiatorType === 'link' && /\.css(\?|$)/.test(e.name)
    );
    return Math.max(nav?.responseEnd ?? 0, css?.responseEnd ?? 0);
  } catch {
    return 0;
  }
}

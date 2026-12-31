/**
 * An agent's picture of a sheet (`export_sheet`), drawn by the app's own export. A sheet that isn't
 * shown is shown for a moment, and a tool that isn't is drawn under the page shown; the user's
 * sheet, view and selection come back as they were (docs/en/architecture/MCP.md, "A picture of a
 * sheet")
 */
import i18n from 'i18next';
import type { PictureAnswer, PictureFormat } from '@shared/mcp/app/messages';
import type { MeasuredSheet, PngFit } from '@features/node-canvas/export/export-sheet';
import { useDrawnTool } from '@ui/drawn-tool';
import { blobToBase64 } from '@utils/filesystem';
import { pause } from '@utils/pause';
import { documentCalled, shownTool, type SheetDrawing } from './open-documents';
import { whenFree } from './open-edits';
import { pictureUnderWay } from './picture-state';
import { holdsText, keepFocus, keepPlace } from './sheet-place';
import { holdUser } from './user-busy';

/** The longest the sheet's results are waited for */
const RESULTS_MS = 10_000;
/** How long a tool may take to be on the page, its first visit among them */
const DRAWN_MS = 5000;
/** A sheet whose nodes were still this long has drawn what came */
const STILL_MS = 200;
const LOOK_EVERY = 50;

export interface PictureRequest {
  id: string;
  sheet: string;
  nodes: string[];
  format: PictureFormat;
  scale?: number;
  fit?: PngFit;
  wait: number;
}

/** Set once the user does anything while another sheet is shown, or nobody waits any more */
interface Ended {
  now: boolean;
}

async function until(isSo: () => boolean, ms: number, ended: Ended): Promise<boolean> {
  for (const last = Date.now() + ms; !isSo(); await pause(LOOK_EVERY))
    if (ended.now || Date.now() > last) return false;
  return true;
}

/** Whether every result came, and is drawn, within the time */
async function untilResults(drawing: SheetDrawing, ended: Ended): Promise<boolean> {
  let still = Date.now();
  const container = drawing.exported()?.engine.getContainer();
  const watch = new MutationObserver(() => (still = Date.now()));
  if (container) watch.observe(container, { childList: true, subtree: true, characterData: true });
  const isDone = () => {
    if (drawing.waits()) still = Date.now();
    return Date.now() - still >= STILL_MS;
  };
  const came = await until(isDone, RESULTS_MS, ended);
  watch.disconnect();
  return came;
}

/** A sheet as it was read from the page; `late`: before all its results were there */
interface Taken {
  measured: MeasuredSheet;
  late: boolean;
  /** How many nodes made with a secret aren't in it */
  leftOut: number;
}

type Exports = typeof import('@features/node-canvas/export/export-sheet');

/** Of the nodes asked for, those that an agent may see */
function seen({ sheet, nodes }: PictureRequest, drawing: SheetDrawing, all: readonly string[]) {
  const asked = nodes.length ? nodes : all;
  const secret = drawing.secret?.(sheet);
  return secret?.size ? asked.filter(id => !secret.has(id)) : asked;
}

/** The sheet shown, unless it isn't the one asked for any more once it's measured */
async function measure(
  { measureSheet }: Exports,
  request: PictureRequest,
  drawing: SheetDrawing,
  late: boolean
): Promise<Taken | PictureAnswer> {
  const { id, sheet, nodes } = request;
  const isStill = () => documentCalled(id) !== null && drawing.isShown(sheet);
  const shown = isStill() ? drawing.exported() : null;
  if (!shown) return { busy: true };
  const nodeIds = seen(request, drawing, shown.nodeIds);
  if (!nodeIds.length) return { secret: true };
  const leftOut = (nodes.length || shown.nodeIds.length) - nodeIds.length;
  const part = nodes.length || leftOut ? { nodeIds, part: true as const } : {};
  const measured = await measureSheet({ ...shown, ...part });
  return isStill() ? { measured, late, leftOut } : { busy: true };
}

async function draw(
  { drawSheet }: Exports,
  { measured, late, leftOut }: Taken,
  { format, scale, fit }: PictureRequest
): Promise<PictureAnswer> {
  const { blob, width, height, scale: used } = await drawSheet(measured, format, fit ?? scale);
  return {
    data: format === 'svg' ? await blob.text() : await blobToBase64(blob),
    ...{ width, height },
    ...(used === null ? {} : { scale: used }),
    ...(late ? { late: true } : {}),
    ...(leftOut ? { leftOut } : {}),
  };
}

const failed = (error: unknown): PictureAnswer => {
  console.error('An agent’s picture of a sheet', error);
  return { refused: error instanceof Error ? error.message : String(error) };
};

/** Whether the request can be drawn at all, as the document is now; null where it can */
function refusedFirst(request: PictureRequest, drawing: SheetDrawing): PictureAnswer | null {
  const { sheet, nodes } = request;
  const there = drawing.nodes(sheet);
  if (there === 'missing') return { changed: true };
  if (there === 'number') return { number: true };
  if (!there.length) return { empty: true };
  if (!nodes.every(node => there.includes(node))) return { changed: true };
  return seen(request, drawing, there).length ? null : { secret: true };
}

/** The sheet the user sees. Nothing of theirs is touched before its results came */
async function takeShown(
  exports: Exports,
  request: PictureRequest,
  drawing: SheetDrawing,
  ended: Ended,
  calledOff: (callOff: () => void) => void
): Promise<Taken | PictureAnswer> {
  const came = await untilResults(drawing, ended);
  const take = async () => {
    const container = drawing.exported()?.engine.getContainer();
    if (!container || holdsText(false)) return { busy: true } as const;
    // The export takes the focus off the sheet: what the user types next would go to the page
    const back = keepFocus(container);
    try {
      return await measure(exports, request, drawing, !came);
    } finally {
      back();
    }
  };
  return new Promise((resolve, reject) => {
    calledOff(
      whenFree<PictureAnswer | (() => Promise<Taken | PictureAnswer>)>(
        request.id,
        request.wait,
        () => refusedFirst(request, drawing) ?? (() => underWay(take)),
        given => (typeof given === 'function' ? void given().then(resolve, reject) : resolve(given))
      )
    );
  });
}

/** A sheet the user doesn't see, or of a tool they don't. Theirs is back once it's measured */
async function takeAway(
  exports: Exports,
  request: PictureRequest,
  drawing: SheetDrawing,
  isOnScreen: boolean,
  ended: Ended
): Promise<Taken | PictureAnswer> {
  const called = documentCalled(request.id);
  if (!called) return { gone: true };
  if (isOnScreen && holdsText(true)) return { busy: true };
  const release = holdUser(() => (ended.now = true));
  let back: (() => Promise<void>) | null = null;
  try {
    if (!isOnScreen) useDrawnTool.setState({ tool: called.tool });
    const isThere = await until(() => drawing.exported() !== null, DRAWN_MS, ended);
    if (!isThere) return ended.now ? { busy: true } : { refused: i18n.t('ui.agents.notDrawn') };
    if (!drawing.isShown(request.sheet)) {
      // What still runs on the sheet shown would be stopped, and would start again after
      if (drawing.holds()) await until(() => !drawing.holds(), RESULTS_MS, ended);
      if (ended.now) return { busy: true };
      if (drawing.holds()) return { held: true };
      const container = drawing.exported()?.engine.getContainer();
      const place = container && keepPlace(container);
      const leave = drawing.visit(request.sheet);
      back = async () => {
        leave();
        await place?.();
      };
    }
    const came = await untilResults(drawing, ended);
    if (ended.now) return { busy: true };
    const taken = await measure(exports, request, drawing, !came);
    return ended.now ? { busy: true } : taken;
  } finally {
    try {
      await back?.();
    } finally {
      useDrawnTool.setState({ tool: null });
      release();
    }
  }
}

/** No agent's change is made while `work` goes on */
async function underWay<Given>(work: () => Promise<Given>): Promise<Given> {
  pictureUnderWay.now = true;
  try {
    return await work();
  } finally {
    pictureUnderWay.now = false;
  }
}

export function pictureOf(
  request: PictureRequest,
  answer: (given: PictureAnswer) => void
): () => void {
  const ended: Ended = { now: false };
  const take = async (drawing: SheetDrawing): Promise<PictureAnswer> => {
    const called = documentCalled(request.id);
    const isOnScreen = !!called && shownTool() === called.tool && drawing.exported() !== null;
    const exports = import('@features/node-canvas/export/export-sheet');
    const taken =
      isOnScreen && drawing.isShown(request.sheet)
        ? await takeShown(await exports, request, drawing, ended, callOff => (off = callOff))
        : await underWay(async () => takeAway(await exports, request, drawing, isOnScreen, ended));
    return 'measured' in taken ? draw(await exports, taken, request) : taken;
  };
  let off = whenFree<PictureAnswer | (() => Promise<PictureAnswer>)>(
    request.id,
    request.wait,
    ({ drawing }) => {
      try {
        return refusedFirst(request, drawing) ?? (() => take(drawing));
      } catch (error) {
        return failed(error);
      }
    },
    given => (typeof given === 'function' ? void given().catch(failed).then(answer) : answer(given))
  );
  return () => {
    ended.now = true;
    off();
  };
}

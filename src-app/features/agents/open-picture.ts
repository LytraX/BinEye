/**
 * An agent's picture of a sheet (`export_sheet`), drawn by the app's own export. A sheet that isn't
 * shown is shown for a moment, and a tool that isn't is drawn under the page shown; the user's
 * sheet, view and selection come back as they were (docs/en/architecture/MCP.md, "A picture of a
 * sheet")
 */
import i18n from 'i18next';
import type { NotChanged, PictureAnswer, PictureFormat } from '@shared/mcp/app/messages';
import type { ExportedSheet, PngFit } from '@features/node-canvas/export/export-sheet';
import { useDrawnTool } from '@ui/drawn-tool';
import { documentCalled, shownTool, type SheetDrawing } from './open-documents';
import { whenFree } from './open-edits';
import { pictureUnderWay } from './picture-state';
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

const pause = () => new Promise<void>(resolve => setTimeout(resolve, LOOK_EVERY));

async function until(isSo: () => boolean, ms: number, ended: Ended): Promise<boolean> {
  for (const last = Date.now() + ms; !isSo(); await pause())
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

const base64Of = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).replace(/^[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error('not read'));
    reader.readAsDataURL(blob);
  });

async function draw(
  sheet: ExportedSheet,
  { nodes, format, scale, fit }: PictureRequest
): Promise<PictureAnswer> {
  const part = nodes.length ? { nodeIds: nodes, part: true as const } : {};
  const { activeElement } = document;
  try {
    const { exportSheet } = await import('@features/node-canvas/export/export-sheet');
    const made = await exportSheet({ ...sheet, ...part }, format, fit ?? scale);
    const { width, height } = made;
    return {
      data: format === 'svg' ? await made.blob.text() : await base64Of(made.blob),
      ...{ width, height },
      ...(made.scale === null ? {} : { scale: made.scale }),
    };
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  } finally {
    // The export takes the focus off the sheet: what the user types next would go to the page
    if (activeElement instanceof HTMLElement && document.activeElement === document.body)
      activeElement.focus({ preventScroll: true });
  }
}

/** Whether the request can be drawn at all, as the document is now; null where it can */
function refusedFirst(
  { sheet, nodes }: PictureRequest,
  drawing: SheetDrawing
): PictureAnswer | null {
  const there = drawing.nodes(sheet);
  if (there === 'missing') return { changed: true };
  if (there === 'number') return { number: true };
  if (!there.length) return { empty: true };
  return nodes.every(node => there.includes(node)) ? null : { changed: true };
}

/** A picture of the sheet the user sees. Nothing of theirs is touched before its results came */
async function drawShown(
  request: PictureRequest,
  drawing: SheetDrawing,
  ended: Ended,
  calledOff: (callOff: () => void) => void
): Promise<PictureAnswer> {
  const came = await untilResults(drawing, ended);
  return new Promise(resolve => {
    calledOff(
      whenFree<PictureAnswer | (() => Promise<PictureAnswer>)>(
        request.id,
        request.wait,
        () => {
          const refused = refusedFirst(request, drawing);
          const sheet = drawing.exported();
          // The user went on to another sheet meanwhile
          if (!refused && (!sheet || !drawing.isShown(request.sheet))) return { busy: true };
          return refused ?? (() => draw(sheet as ExportedSheet, request));
        },
        given =>
          typeof given === 'function'
            ? void given().then(made => resolve(withLate(made, !came)))
            : resolve(given)
      )
    );
  });
}

const withLate = (made: PictureAnswer, late: boolean): PictureAnswer =>
  late && 'data' in made ? { ...made, late: true } : made;

/** A picture of a sheet the user doesn't see, or of a tool they don't */
async function drawAway(
  request: PictureRequest,
  drawing: SheetDrawing,
  isOnScreen: boolean,
  ended: Ended
): Promise<PictureAnswer> {
  const called = documentCalled(request.id);
  if (!called) return { gone: true };
  const release = holdUser(() => (ended.now = true));
  let back: (() => void) | null = null;
  try {
    if (!isOnScreen) useDrawnTool.setState({ tool: called.tool });
    const isThere = await until(() => drawing.exported() !== null, DRAWN_MS, ended);
    if (!isThere) return ended.now ? { busy: true } : { refused: i18n.t('ui.agents.notDrawn') };
    if (!drawing.isShown(request.sheet)) {
      // What still runs on the sheet shown would be stopped, and would start again after
      if (drawing.holds()) await until(() => !drawing.holds(), RESULTS_MS, ended);
      if (ended.now) return { busy: true };
      if (drawing.holds()) return { held: true };
      back = drawing.visit(request.sheet);
    }
    const came = await untilResults(drawing, ended);
    const sheet = drawing.exported();
    if (ended.now || !sheet) return { busy: true };
    return withLate(await draw(sheet, request), !came);
  } finally {
    back?.();
    useDrawnTool.setState({ tool: null });
    release();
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
    if (isOnScreen && drawing.isShown(request.sheet))
      return drawShown(request, drawing, ended, callOff => (off = callOff));
    pictureUnderWay.now = true;
    try {
      return await drawAway(request, drawing, isOnScreen, ended);
    } finally {
      pictureUnderWay.now = false;
    }
  };
  let off = whenFree<PictureAnswer | NotChanged | (() => Promise<PictureAnswer>)>(
    request.id,
    request.wait,
    ({ drawing }) => refusedFirst(request, drawing) ?? (() => take(drawing)),
    given => (typeof given === 'function' ? void given().then(answer) : answer(given))
  );
  return () => {
    ended.now = true;
    off();
  };
}

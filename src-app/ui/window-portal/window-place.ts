/**
 * Where a window the page opens goes (UI.md, "The sidebar's window"): pure functions over
 * rectangles in the browser's screen coordinates (CSS pixels, y downwards). The rules for a saved
 * place are the desktop's (src-bin/infrastructure/WindowPlacement.cpp, `placeWindow`):
 * - the screen it lands on is the one it overlaps most, or the page's own when it overlaps none;
 * - its size is at least `MIN_SIZE` and at most that screen's work area; a window made smaller is
 *   moved in so it fits;
 * - its place is kept while its title bar can be reached on some screen, else it's centred.
 * A page knows only the screen it's on until the reader lets it see the others, so a place that
 * isn't there can need a question first (`planOpening`).
 */

export interface Rect {
  x: number;
  y: number;
  /** Of the window's content: what `window.open` takes */
  width: number;
  height: number;
}

/** The smallest content a window is opened with */
export const MIN_SIZE = { width: 280, height: 240 } as const;
/** What the browser draws around the content, at most: its title and address bars, its borders */
export const FRAME = { width: 16, height: 80 } as const;
/** The title bar that must be reachable: its top strip, the middle half of its width */
const GRIP = { height: 32, reachWidth: 120, reachHeight: 24 } as const;

const right = (r: Rect) => r.x + r.width;
const bottom = (r: Rect) => r.y + r.height;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.max(0, Math.min(right(a), right(b)) - Math.max(a.x, b.x)),
    height: Math.max(0, Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)),
  };
}

/** The screen a rectangle overlaps most; -1 when it's on none */
function mostOverlapping(bounds: Rect, screens: readonly Rect[]): number {
  let best = -1;
  let area = 0;
  screens.forEach((screen, i) => {
    const o = overlap(bounds, screen);
    if (o.width * o.height > area) {
      area = o.width * o.height;
      best = i;
    }
  });
  return best;
}

function reachable(bounds: Rect, screens: readonly Rect[]): boolean {
  const grip = {
    x: bounds.x + bounds.width / 4,
    y: bounds.y,
    width: bounds.width / 2,
    height: Math.min(GRIP.height, bounds.height),
  };
  return screens.some(screen => {
    const o = overlap(grip, screen);
    return o.width >= GRIP.reachWidth && o.height >= GRIP.reachHeight;
  });
}

/** A size within the minimum and a screen's work area, the browser's frame counted */
function fitSize(size: Pick<Rect, 'width' | 'height'>, work: Rect) {
  return {
    width: Math.max(MIN_SIZE.width, Math.min(size.width, work.width - FRAME.width)),
    height: Math.max(MIN_SIZE.height, Math.min(size.height, work.height - FRAME.height)),
  };
}

/** A saved place checked against the work areas there are; `home` is the page's own screen */
export function placeWindow(saved: Rect, screens: readonly Rect[], home = 0): Rect {
  const found = mostOverlapping(saved, screens);
  const work = screens[found < 0 ? home : found];
  const { width, height } = fitSize(saved, work);
  const bounds = { x: saved.x, y: saved.y, width, height };
  if (width !== saved.width || height !== saved.height) {
    bounds.x = clamp(bounds.x, work.x, right(work) - FRAME.width - width);
    bounds.y = clamp(bounds.y, work.y, bottom(work) - FRAME.height - height);
  }
  if (reachable(bounds, screens)) return bounds;
  return {
    x: Math.round(work.x + (work.width - FRAME.width - width) / 2),
    y: Math.round(work.y + (work.height - FRAME.height - height) / 2),
    width,
    height,
  };
}

/**
 * Beside the page's window, on its screen: after it, else before it, else over it at the screen's
 * right edge
 */
export function placeBeside(page: Rect, size: Pick<Rect, 'width' | 'height'>, work: Rect): Rect {
  const { width, height } = fitSize(size, work);
  const outer = width + FRAME.width;
  const x =
    right(page) + outer <= right(work)
      ? Math.max(right(page), work.x)
      : page.x - outer >= work.x
        ? page.x - outer
        : right(work) - outer;
  return { x, y: clamp(page.y, work.y, bottom(work) - FRAME.height - height), width, height };
}

export interface Opening {
  /** Where to open it now */
  bounds: Rect;
  /** Its saved place isn't on the page's screen: the other screens must be seen to go there */
  elsewhere: boolean;
}

/**
 * Where to open a window now. `screens`: every work area, when the page may know them;
 * `onlyScreen`: the browser says there's no other, so a place that isn't here is nowhere
 */
export function planOpening(given: {
  saved: Rect | null;
  size: Pick<Rect, 'width' | 'height'>;
  page: Rect;
  here: Rect;
  screens: readonly Rect[] | null;
  onlyScreen: boolean;
}): Opening {
  const { saved, page, here } = given;
  if (!saved) return { bounds: placeBeside(page, given.size, here), elsewhere: false };
  const { screens } = given;
  if (screens?.length) {
    const home = Math.max(0, mostOverlapping(here, screens));
    return { bounds: placeWindow(saved, screens, home), elsewhere: false };
  }
  const centre = { x: saved.x + saved.width / 2, y: saved.y + saved.height / 2 };
  const isHere =
    centre.x >= here.x && centre.x < right(here) && centre.y >= here.y && centre.y < bottom(here);
  if (isHere || given.onlyScreen) return { bounds: placeWindow(saved, [here]), elsewhere: false };
  return { bounds: placeBeside(page, saved, here), elsewhere: true };
}

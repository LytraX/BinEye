/**
 * The sidebar's own window (UI.md, "The sidebar's window"): a popup the page opens and draws the
 * sidebar into (sidebar-window-view.tsx).
 * - **Opened** in the click's own handler, or the browser blocks it. Its page
 *   (public/sidebar-window.html) says when it's ready, at its first load and at each reload, and
 *   the sidebar is drawn then. Opening it again shows it: the page never closes it for that.
 * - **Closed** by its own close button, or with the page. A window whose page went and neither
 *   closed nor came back is closed here, so none stays blank.
 * - **Its place** is kept in this device's settings when the reader moves or resizes it. A place on
 *   another screen needs the browser's permission, asked in the same click; meanwhile, and without
 *   it, the window is beside the page's.
 * The web's and the PWA's only (`hasSidebarWindow`).
 */
import i18n from 'i18next';
import { showSnack } from '@shared/ui/snack';
import { isCppBackend, isVSCode } from '@utils/system';
import { planOpening, placeWindow, type Rect } from '@ui/window-portal/window-place';
import {
  askScreens,
  isOnlyScreen,
  knownScreens,
  pageBounds,
  pageScreen,
  readScreensIfAllowed,
} from '@ui/window-portal/window-screens';
import { useBmSettings } from '@/bitsmixer/stores/bm-settings';
import { sidebarTabs, windowTabs } from './sidebar';
import { isSidebarWindowOpen, useSidebarWindow } from './sidebar-window-state';

/** The hosts that open the window: the web and the installed PWA */
export const hasSidebarWindow = !isCppBackend && !isVSCode;

const NAME = 'bineye-sidebar';
const PAGE = '/sidebar-window.html';
/** What the window's page says at each load */
export const READY = 'bineye-sidebar-window-ready';
/** A first opening's content size, in CSS pixels */
const DEFAULT_SIZE = { width: 520, height: 760 } as const;
/** How often the window's place is looked at: no event says a window moved */
export const PLACE_POLL_MS = 500;
/** After the page places the window, what the system makes of it isn't the reader's move */
export const PLACING_MS = 1000;
/** A browser's frame around the content is never larger */
const FRAME_MAX = { width: 64, height: 200 } as const;
/** A window whose page isn't ready by then is closed */
export const READY_WAIT_MS = 10000;

const toPlace = (r: Rect) => [r.x, r.y, r.width, r.height];

function savedPlace(): Rect | null {
  const [x, y, width, height] = useBmSettings.getState().sidebar.windowPlace;
  return height === undefined ? null : { x, y, width, height };
}

/** The window's place now; null while it's minimized, closing or between two pages */
function placeOf(win: Window): Rect | null {
  try {
    const { screenX, screenY, innerWidth, innerHeight } = win;
    // Windows puts a minimized window far off every screen
    if (win.closed || screenX <= -30000 || screenY <= -30000) return null;
    if (innerWidth < 50 || innerHeight < 50) return null;
    return { x: screenX, y: screenY, width: innerWidth, height: innerHeight };
  } catch {
    return null;
  }
}

/** The open window's place as last seen, and until when a change is the page's own doing */
let seen: number[] = [];
let placingUntil = 0;
/** The place the page gives the window meanwhile: opened there, or moved there once open */
let given: { at: Rect; moved: boolean } | null = null;
let stop: (() => void) | null = null;

/** Keeps the window's place when the reader changed it */
function keepPlace(win: Window): void {
  const now = placeOf(win);
  if (!now) return;
  const place = toPlace(now);
  const changed = place.some((n, i) => n !== seen[i]);
  seen = place;
  if (given) {
    if (performance.now() < placingUntil) putAt(win, given.at, given.moved);
    // What the placing came to: the reader's moves are told from here
    else given = null;
  } else if (changed) useBmSettings.getState().setSidebarSetting('windowPlace', place);
}

function placing(at: Rect, moved: boolean): void {
  given = { at, moved };
  placingUntil = performance.now() + PLACING_MS;
}

/**
 * Gives the window's content this size: a browser can open it a pixel off the size asked for, and
 * each opening would lose another. A window is told its size with its frame, whose size is right
 * only once the window has settled: just opened, it can still be the page's own window's
 */
function sizeContent(win: Window, { width, height }: Rect): void {
  if (win.innerWidth === width && win.innerHeight === height) return;
  const frame = {
    width: win.outerWidth - win.innerWidth,
    height: win.outerHeight - win.innerHeight,
  };
  if (frame.width < 0 || frame.height < 0) return;
  if (frame.width > FRAME_MAX.width || frame.height > FRAME_MAX.height) return;
  win.resizeTo(width + frame.width, height + frame.height);
}

/**
 * Puts the window at its place, when it isn't: a move asked for while the browser is still opening
 * the window can be lost, so it's asked again while the window is being placed
 */
function putAt(win: Window, at: Rect, move: boolean): void {
  if (move && (win.screenX !== at.x || win.screenY !== at.y)) win.moveTo(at.x, at.y);
  sizeContent(win, at);
}

/** The place of a window opened where it was, once the other screens may be seen */
async function moveToSaved(win: Window, saved: Rect, screens: Promise<Rect[] | null>) {
  const works = await screens;
  if (!works?.length || useSidebarWindow.getState().win !== win || win.closed) return;
  const to = placeWindow(saved, works);
  placing(to, true);
  putAt(win, to, true);
}

/** Follows an opened window until it's gone */
function follow(win: Window): () => void {
  let loads = 0;
  let waitingSince: number | null = performance.now();
  const ready = (e: MessageEvent) => {
    if (e.source !== win || e.origin !== location.origin || e.data !== READY) return;
    waitingSince = null;
    useSidebarWindow.setState({ page: ++loads });
  };
  const offPage = useSidebarWindow.subscribe((s, prev) => {
    if (s.win === win && s.page === 0 && prev.page !== 0) waitingSince = performance.now();
  });
  const timer = setInterval(() => {
    if (win.closed) {
      ended();
    } else if (waitingSince !== null && performance.now() - waitingSince > READY_WAIT_MS) {
      const never = loads === 0;
      closeSidebarWindow();
      if (never) showSnack(i18n.t('tools.bitsmixer.sidebar.window.failed'), { variant: 'error' });
    } else keepPlace(win);
  }, PLACE_POLL_MS);
  // eslint-disable-next-line no-restricted-properties -- the page hears its window's messages
  window.addEventListener('message', ready);
  // eslint-disable-next-line no-restricted-properties -- the page's own end closes its window
  window.addEventListener('pagehide', closeSidebarWindow);
  return () => {
    clearInterval(timer);
    offPage();
    // eslint-disable-next-line no-restricted-properties -- as above
    window.removeEventListener('message', ready);
    // eslint-disable-next-line no-restricted-properties -- as above
    window.removeEventListener('pagehide', closeSidebarWindow);
  };
}

function ended(): void {
  stop?.();
  stop = null;
  useSidebarWindow.setState({ win: null, page: 0 });
}

/** Closes the window, its place kept */
export function closeSidebarWindow(): void {
  const { win } = useSidebarWindow.getState();
  if (!win) return;
  keepPlace(win);
  ended();
  win.close();
}

/** The window's page went: closed, or loading again (it says when it's ready) */
export function sidebarWindowPageGone(): void {
  const { win } = useSidebarWindow.getState();
  if (!win) return;
  keepPlace(win);
  useSidebarWindow.setState({ page: 0 });
}

/** The window opened, with a tab when one is given; brought to the front when it's open already */
export function openSidebarWindow(id?: string): void {
  if (isSidebarWindowOpen()) {
    showSidebarWindow();
    return;
  }
  const saved = savedPlace();
  const { bounds, elsewhere } = planOpening({
    saved,
    size: DEFAULT_SIZE,
    page: pageBounds(window),
    here: pageScreen(window),
    screens: knownScreens(),
    onlyScreen: isOnlyScreen(window),
  });
  // Asked before the window opens: opening one uses the click up, and the browser asks only in one
  const screens = elsewhere ? askScreens(window) : null;
  const win = window.open(
    PAGE,
    NAME,
    `popup,left=${bounds.x},top=${bounds.y},width=${bounds.width},height=${bounds.height}`
  );
  if (!win) {
    showSnack(i18n.t('tools.bitsmixer.sidebar.window.blocked'), { variant: 'warning' });
    return;
  }
  seen = [];
  placing(bounds, false);
  stop = follow(win);
  useSidebarWindow.setState({ win, page: 0 });
  if (saved && screens) void moveToSaved(win, saved, screens);
  if (id !== undefined) windowTabs.choose(id);
  else {
    // With no tab of its own yet, it starts from what the panel shows
    const { active } = sidebarTabs.state.tabs;
    if (active !== null && windowTabs.state.tabs.active === null) windowTabs.choose(active);
  }
}

/** Brings the window to the front */
export function showSidebarWindow(): void {
  useSidebarWindow.getState().win?.focus();
}

/** Reads the screens ahead for a place kept, when the reader has allowed it before */
export function prepareSidebarWindow(): void {
  if (hasSidebarWindow && savedPlace() && !isOnlyScreen(window)) void readScreensIfAllowed(window);
}

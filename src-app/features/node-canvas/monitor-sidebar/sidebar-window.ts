/**
 * The monitor sidebar's own window, for every tool that has the sidebar (node-canvas/README.md, "The
 * sidebar's window"): a popup the page opens and draws the sidebar into (sidebar-window-view.tsx).
 * Each tool makes one with `createSidebarWindow`, and each has a state, a name and a place of its own.
 * - **Opened** in the click's own handler, or the browser blocks it. Its page
 *   (public/sidebar-window.html) says when it's ready, at its first load and at each reload, and
 *   the sidebar is drawn then. Opening it again shows it: the page never closes it for that.
 * - **Closed** by its own close button, or with the page. A window whose page went and neither
 *   closed nor came back is closed here, so none stays blank.
 * - **Its place** is kept in this device's settings when the reader moves or resizes it. A place on
 *   another screen needs the browser's permission, asked in the same click; meanwhile, and without
 *   it, the window is beside the page's. Without a place yet it opens there too, a step aside when
 *   another tool's window is open, which opened at the same place.
 * - **On the desktop** the host makes the window, a native one (HOST.md, "The sidebar's window"),
 *   and its place is the host's: the page neither places it, nor looks where it is, nor asks for
 *   the screens. The window that was open when the app quit, or when the page loaded again, is
 *   opened again once the tool is shown, without taking the focus.
 * Every host's but VS Code's (`hasSidebarWindow`).
 */
import i18n from 'i18next';
import { showSnack } from '@shared/ui/snack';
import { isCppBackend, isVSCode } from '@utils/system';
import type { DesktopBindings } from '@shared/host/bindings';
import type { Tool } from '@shared/domain/tools';
import { planOpening, placeWindow, type Rect } from '@ui/window-portal/window-place';
import {
  askScreens,
  isOnlyScreen,
  knownScreens,
  pageBounds,
  pageScreen,
  readScreensIfAllowed,
} from '@ui/window-portal/window-screens';
import type { SidebarTabs } from './sidebar-store';
import type { SidebarWindowStore } from './sidebar-window-state';

/** The hosts that open the window: the web, the installed PWA and the desktop app */
export const hasSidebarWindow = !isVSCode;
/** The host places the window and keeps its place, not the page */
const hostPlaces = isCppBackend;
const host = globalThis as Partial<DesktopBindings>;

const PAGE = '/sidebar-window.html';
/**
 * The page's address, which tells the desktop host whose window it is, and whether it's to come
 * without the focus (SidebarRules.h). BitsMixer's has no name in it
 */
function addressOf(tool: Tool, { quiet }: { quiet: boolean }): string {
  const words = [tool !== 'bitsmixer' && tool, quiet && 'quiet'].filter(Boolean).join('&');
  return words ? `${PAGE}#${words}` : PAGE;
}
/** What the window's page says at each load */
export const READY = 'bineye-sidebar-window-ready';
/** What a browser draws around the content: `window.open` takes the content's size */
export const FRAME = { width: 16, height: 73 } as const;
/** A first opening's size */
const DEFAULT_SIZE = { width: 520 + FRAME.width, height: 760 + FRAME.height } as const;
/** How often the window's place is looked at: no event says a window moved */
export const PLACE_POLL_MS = 500;
/** And while the page places it */
export const PLACING_POLL_MS = 50;
/** Looks in a row with the window still, after which a place it was asked for and isn't at stays so */
const REFUSED_LOOKS = 4;
/** A size the browser makes this near the one asked for is its rounding */
const ROUNDED_MAX = 3;
/** The page places the window for at most this long */
export const PLACING_MS = 1000;
/** A window whose page isn't ready by then is closed */
export const READY_WAIT_MS = 10000;

type Place = [x: number, y: number, width: number, height: number];
const toPlace = (r: Rect): Place => [r.x, r.y, r.width, r.height];
const samePlace = (a: readonly number[], b: readonly number[]) => a.every((n, i) => n === b[i]);
/**
 * A place's number as another, what the browser rounds aside: on a screen scaled by a fraction (a
 * Windows display scale of 175 %) a size asked for comes out a pixel or two larger, and one left
 * alone is told a pixel off as the window moves
 */
const sameRounded = (place: readonly number[], other: readonly number[], i: number) =>
  Math.abs(place[i] - other[i]) <= (i < 2 ? 0 : 1);

/** The window's place now; null while it's minimized, closing or between two pages */
function placeOf(win: Window): Place | null {
  try {
    const { screenX, screenY, outerWidth, outerHeight } = win;
    // Windows puts a minimized window far off every screen
    if (win.closed || screenX <= -30000 || screenY <= -30000) return null;
    if (outerWidth < 50 || outerHeight < 50) return null;
    return [screenX, screenY, outerWidth, outerHeight];
  } catch {
    return null;
  }
}

/**
 * The page placing its window. A browser opens one nearly where it's asked to, a pixel off or on
 * another screen first, and for a few milliseconds meanwhile says the page's own window's size for
 * the new one's. So the window is looked at often and asked again, and the placing ends as soon as
 * the window stands at its place in two looks running, a tenth of a second after it opened: from
 * then on a change is the reader's
 */
interface Placing {
  at: Place;
  /** Moved there once open; else opened there, its position as the browser made it */
  moved: boolean;
  until: number;
  /** The size to ask for, as it must be for the browser to make it the one wanted; how often asked */
  ask: [width: number, height: number];
  asked: number;
  /** The last look, and the looks in a row that were the same */
  last: Place | null;
  still: number;
  timer: ReturnType<typeof setInterval>;
}

/** What a tool gives its window */
export interface SidebarWindowOptions<Mode extends string> {
  /** Whose window it is, for the desktop host */
  tool: Tool;
  state: SidebarWindowStore;
  /** The browser's name of the window: another tool's `window.open` by the same name would take it over */
  name: string;
  /** The panel's tabs, and the window's own */
  tabs: { panel: SidebarTabs<Mode>; window: SidebarTabs<Mode> };
  /** Where its place is kept (`MonitorSidebarSettings.windowPlace`) */
  place: { get: () => readonly number[]; set: (place: number[]) => void };
  /** It closed for good, not to load again */
  onClosed?: (win: Window) => void;
}

export interface SidebarWindow {
  state: SidebarWindowStore;
  /** The window opened, on a tab when one is given; brought to the front when it's open already */
  open: (id?: string) => void;
  /** Brings the window to the front */
  show: () => void;
  /** Closes the window, its place kept */
  close: () => void;
  /** The window's page went: closed, or loading again (it says when it's ready) */
  pageGone: () => void;
  /**
   * The tool is shown: the desktop's window opens again; elsewhere the screens are read ahead for a
   * place kept, when the reader has allowed it before
   */
  prepare: () => void;
  /** As a page just loaded, for the tests */
  forgetReopened: () => void;
}

/** Every tool's that is open */
const openWindows = new Set<Window>();

export function createSidebarWindow<Mode extends string = never>({
  tool,
  state,
  name,
  tabs,
  place: kept,
  onClosed,
}: SidebarWindowOptions<Mode>): SidebarWindow {
  let placing: Placing | null = null;
  /** The place the page gave the window, and what the browser made of it */
  let given: { asked: Place; got: Place } | null = null;
  /** The open window's place as last seen, once the page has placed it */
  let seen: Place | null = null;
  let stop: (() => void) | null = null;
  let reopened = false;

  function savedPlace(): Rect | null {
    const [x, y, width, height] = kept.get();
    return height === undefined ? null : { x, y, width, height };
  }

  /** Keeps the window's place when the reader changed it */
  function keepPlace(win: Window): void {
    if (hostPlaces || placing) return;
    const now = placeOf(win);
    if (!now) return;
    if (seen && !samePlace(now, seen)) {
      // What the reader left alone is kept as it was asked for, not as the browser rounded it, or
      // each opening would be another pixel off
      const was = given ?? { asked: now, got: now };
      const alone = now.map((_, i) => given !== null && sameRounded(now, was.got, i));
      if (!alone.every(Boolean)) {
        const asked = now.map((n, i) => (alone[i] ? was.asked[i] : n)) as Place;
        given = { asked, got: now.map((n, i) => (alone[i] ? was.got[i] : n)) as Place };
        kept.set(asked);
      }
    }
    seen = now;
  }

  function endPlacing(): void {
    if (!placing) return;
    clearInterval(placing.timer);
    if (placing.last) given = { asked: placing.at, got: placing.last };
    seen = placing.last;
    placing = null;
  }

  function place(win: Window, at: Rect, moved: boolean): void {
    endPlacing();
    placing = {
      at: toPlace(at),
      moved,
      until: performance.now() + PLACING_MS,
      ask: [at.width, at.height],
      asked: 0,
      last: null,
      still: 0,
      timer: setInterval(() => lookAgain(win), PLACING_POLL_MS),
    };
  }

  /** One look at a window being placed: asked again when it isn't there, done when it is */
  function lookAgain(win: Window): void {
    if (!placing) return;
    const now = placeOf(win);
    const [x, y, width, height] = placing.at;
    const late = performance.now() >= placing.until;
    if (now) {
      const exact = now[2] === width && now[3] === height;
      const near = sameRounded(now, placing.at, 2) && sameRounded(now, placing.at, 3);
      const sized = exact || (near && placing.asked > 1);
      const there = sized && (!placing.moved || (now[0] === x && now[1] === y));
      // The page's own size isn't the new window's, so nothing is told from it
      const pages = !sized && now[2] === window.outerWidth && now[3] === window.outerHeight;
      if (!pages || late) {
        placing.still = placing.last && samePlace(now, placing.last) ? placing.still + 1 : 0;
        placing.last = now;
      }
      if (placing.still >= (there ? 1 : REFUSED_LOOKS)) return endPlacing();
      if (!there && !late) {
        if (placing.moved) win.moveTo(x, y);
        const off = [now[2] - width, now[3] - height];
        // It stands, near the size asked for: what the browser added is taken off the next asking
        if (placing.still > 0 && off.every(n => Math.abs(n) <= ROUNDED_MAX))
          placing.ask = [placing.ask[0] - off[0], placing.ask[1] - off[1]];
        win.resizeTo(...placing.ask);
        placing.asked++;
      }
    }
    if (late) endPlacing();
  }

  /**
   * The place of a window opened where it was, once the other screens may be seen. A reader who moved
   * the window while the browser asked has chosen its place
   */
  async function moveToSaved(win: Window, saved: Rect, screens: Promise<Rect[] | null>) {
    const works = await screens;
    if (!works?.length || state.getState().win !== win || win.closed) return;
    const now = placeOf(win);
    if (!placing && now && seen && !samePlace(now, seen)) return;
    if (!samePlace(toPlace(saved), kept.get())) return;
    place(win, placeWindow(saved, works), true);
  }

  /** Follows an opened window until it's gone */
  function follow(win: Window): () => void {
    let loads = 0;
    let waitingSince: number | null = performance.now();
    const ready = (e: MessageEvent) => {
      if (e.source !== win || e.origin !== location.origin || e.data !== READY) return;
      waitingSince = null;
      state.setState({ page: ++loads });
    };
    const offPage = state.subscribe((s, prev) => {
      if (s.win === win && s.page === 0 && prev.page !== 0) waitingSince = performance.now();
    });
    const timer = setInterval(() => {
      if (win.closed) {
        ended();
      } else if (waitingSince !== null && performance.now() - waitingSince > READY_WAIT_MS) {
        const never = loads === 0;
        close();
        if (never) showSnack(i18n.t('ui.monitorSidebar.window.failed'), { variant: 'error' });
      } else keepPlace(win);
    }, PLACE_POLL_MS);
    // eslint-disable-next-line no-restricted-properties -- the page hears its window's messages
    window.addEventListener('message', ready);
    // eslint-disable-next-line no-restricted-properties -- the page's own end closes its window
    window.addEventListener('pagehide', close);
    return () => {
      clearInterval(timer);
      offPage();
      // eslint-disable-next-line no-restricted-properties -- as above
      window.removeEventListener('message', ready);
      // eslint-disable-next-line no-restricted-properties -- as above
      window.removeEventListener('pagehide', close);
    };
  }

  function ended(): void {
    const { win } = state.getState();
    stop?.();
    stop = null;
    endPlacing();
    state.setState({ win: null, page: 0 });
    if (!win) return;
    openWindows.delete(win);
    onClosed?.(win);
  }

  function close(): void {
    const { win } = state.getState();
    if (!win) return;
    keepPlace(win);
    ended();
    win.close();
  }

  function pageGone(): void {
    const { win } = state.getState();
    if (!win) return;
    keepPlace(win);
    state.setState({ page: 0 });
  }

  /** Opens the window where it was, or beside the page's, as far as the browser lets the page */
  function openPlaced(): Window | null {
    const saved = savedPlace();
    const { bounds, elsewhere } = planOpening({
      saved,
      size: DEFAULT_SIZE,
      page: pageBounds(window),
      here: pageScreen(window),
      screens: knownScreens(),
      onlyScreen: isOnlyScreen(window),
      another: openWindows.size > 0,
    });
    // Asked before the window opens: opening one uses the click up, and the browser asks only in one
    const screens = elsewhere ? askScreens(window) : null;
    const { width, height } = bounds;
    const win = window.open(
      addressOf(tool, { quiet: false }),
      name,
      `popup,left=${bounds.x},top=${bounds.y},width=${width - FRAME.width},height=${height - FRAME.height}`
    );
    if (!win) return null;
    seen = given = null;
    place(win, bounds, false);
    if (saved && screens) void moveToSaved(win, saved, screens);
    return win;
  }

  function opened(win: Window): void {
    openWindows.add(win);
    stop = follow(win);
    state.setState({ win, page: 0 });
  }

  function open(id?: string): void {
    const { win: was } = state.getState();
    if (was && !was.closed) {
      if (id !== undefined) tabs.window.choose(id);
      show();
      return;
    }
    // Closed a moment ago, and not seen yet
    if (was) ended();
    const win = hostPlaces
      ? window.open(addressOf(tool, { quiet: false }), name, 'popup')
      : openPlaced();
    if (!win) {
      const words = hostPlaces ? 'failed' : 'blocked';
      showSnack(i18n.t(`ui.monitorSidebar.window.${words}`), { variant: 'warning' });
      return;
    }
    opened(win);
    if (id !== undefined) tabs.window.choose(id);
    else {
      // With no tab of its own yet, it starts from what the panel shows
      const { active } = tabs.panel.state.tabs;
      if (active !== null && tabs.window.state.tabs.active === null) tabs.window.follow(active);
    }
  }

  function show(): void {
    const { win } = state.getState();
    // A page's own `focus()` restores no minimized window, and may not raise one
    if (win && host.raiseSidebarWindow) host.raiseSidebarWindow(tool).catch(() => win.focus());
    else win?.focus();
  }

  /** The desktop's window that was open when the app quit, or before this page loaded, opened again */
  async function reopen(): Promise<void> {
    if (reopened) return;
    reopened = true;
    const was = await host.sidebarWindowWasOpen?.(tool).catch(() => null);
    // Opened by the reader meanwhile
    if (!was?.open || state.getState().win) return;
    // Its tabs are the ones it kept, read as they're shown
    const win = window.open(addressOf(tool, { quiet: true }), name, 'popup');
    if (win) opened(win);
  }

  function prepare(): void {
    if (!hasSidebarWindow) return;
    if (hostPlaces) void reopen();
    else if (savedPlace() && !isOnlyScreen(window)) void readScreensIfAllowed(window);
  }

  return {
    state,
    open,
    show,
    close,
    pageGone,
    prepare,
    forgetReopened: () => {
      reopened = false;
    },
  };
}

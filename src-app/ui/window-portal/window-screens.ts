/**
 * The screens as a page can see them: its own always, every one once the reader allows it (the
 * Window Management permission). Firefox and Safari have no such question.
 */
import type { Rect } from './window-place';

interface ScreenDetailed {
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}

/** The live list the browser gives with the permission */
interface ScreenDetails {
  readonly screens: readonly ScreenDetailed[];
}

type ScreensWindow = Window & { getScreenDetails?: () => Promise<ScreenDetails> };

const workOf = (s: ScreenDetailed): Rect => ({
  x: s.availLeft,
  y: s.availTop,
  width: s.availWidth,
  height: s.availHeight,
});

let details: ScreenDetails | null = null;
/** Refused, unsupported or failed once: not asked again while the page is open */
let refused = false;

/** The work area of the screen the page is on */
export function pageScreen(win: Window): Rect {
  const {
    availLeft = 0,
    availTop = 0,
    availWidth,
    availHeight,
  }: Partial<ScreenDetailed> & Screen = win.screen;
  return { x: availLeft, y: availTop, width: availWidth, height: availHeight };
}

/** The page's window itself */
export function pageBounds(win: Window): Rect {
  return { x: win.screenX, y: win.screenY, width: win.outerWidth, height: win.outerHeight };
}

/** The browser says the page's screen is the only one (false when it doesn't say) */
export function isOnlyScreen(win: Window): boolean {
  return (win.screen as { isExtended?: boolean }).isExtended === false;
}

/** Every screen's work area, when the reader has allowed it; null before */
export function knownScreens(): Rect[] | null {
  return details ? details.screens.map(workOf) : null;
}

/**
 * Every screen's work area, asking for the permission if it was never answered. The browser asks
 * only in a click's handler, before anything else uses the click (opening a window does). Null when
 * it's refused, unsupported or fails, and from then on without a question
 */
export async function askScreens(win: Window): Promise<Rect[] | null> {
  if (details || refused) return knownScreens();
  const ask = (win as ScreensWindow).getScreenDetails;
  try {
    if (!ask) throw new Error('unsupported');
    details = await ask.call(win);
  } catch {
    refused = true;
  }
  return knownScreens();
}

/** Reads the screens ahead when the permission was given before: this asks nothing */
export async function readScreensIfAllowed(win: Window): Promise<void> {
  if (details || refused || !(win as ScreensWindow).getScreenDetails) return;
  try {
    const name = 'window-management' as PermissionName;
    const { state } = await win.navigator.permissions.query({ name });
    if (state === 'granted') await askScreens(win);
  } catch {
    // A browser without this permission's name: asked when it's needed
  }
}

/** Tests: nothing asked yet */
export function forgetScreens(): void {
  details = null;
  refused = false;
}

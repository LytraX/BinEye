/**
 * The styles of UI the page's tree draws into another window (UI.md, "Drawn in another window"): the
 * app has one edit popper, which opens in the window of its field. It's outside that window's
 * portal, so the styles the library makes for it would go to the page and reach the window only as a
 * copy; with `WindowStyles` round it they're made in the window, as its portal's are. A copy isn't
 * the same thing: a browser reads a rule back without a shorthand set from a variable and partly
 * overridden (an input's border).
 */
import type { ReactNode } from 'react';
import type { EmotionCache } from '@emotion/cache';
import { __unsafe_useEmotionCache as usePageCache, CacheProvider } from '@emotion/react';

/** The style cache of each window drawn into */
const caches = new Map<Window, EmotionCache>();

/** Lists a window's style cache while its portal is drawn; the returned function takes it away */
export function addWindowCache(win: Window, cache: EmotionCache): () => void {
  caches.set(win, cache);
  return () => {
    if (caches.get(win) === cache) caches.delete(win);
  };
}

/** Makes its children's styles in `win`: a window drawn into, or the page's own */
export function WindowStyles({ win, children }: { win: Window; children: ReactNode }) {
  const pageCache = usePageCache();
  const cache = caches.get(win) ?? pageCache;
  return cache ? <CacheProvider value={cache}>{children}</CacheProvider> : children;
}

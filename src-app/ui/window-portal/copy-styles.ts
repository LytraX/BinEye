/**
 * A window drawn into wears the page's styles: the style sheets of the page's head (`<style>` and
 * `<link rel="stylesheet">`) are copied into the window's head in their order, and kept in step
 * while it's open (a sheet added, changed, switched off or taken away: Vite's hot updates, a tool's
 * styles loaded later). The root element's attributes (the theme's colour scheme) and the body's
 * classes follow the page's too.
 * - **Rules with no text.** A style library's fast insertion leaves its `<style>` empty and adds its
 *   rules through the CSS object model, which changes no element. Their copy gets only the rules
 *   added since the last look (`insertRule`); it's made again only when the rules changed in
 *   another way (one taken away, or put before others). A rule edited in place isn't seen.
 *   A rule's text read back isn't always what was inserted (a shorthand set from a variable and
 *   partly overridden is lost), so UI drawn into the window has its styles made there, never only
 *   copied (window-styles.tsx).
 * - **At once.** The page's own style cache says when it adds a rule (`cache`), so a component the
 *   page draws into the window is never there without its styles. A slow look at
 *   the empty elements and at each sheet's `disabled` (a property, no element's change) finds what
 *   nothing announced.
 * - **The order.** The window's own style cache starts at `point`, right after the copies of the
 *   page cache's elements: a sheet the page has after its library's styles is after them here too,
 *   so two rules of equal weight win the same way in both windows.
 */

const COPY_MARK = 'data-window-portal-copy';
const POINT_MARK = 'data-window-portal-styles';
/** How often changes nothing announced are looked for */
export const RULES_POLL_MS = 1000;

type SheetElement = HTMLStyleElement | HTMLLinkElement;

/** The page's style cache, as the style library gives it: what inserts, and its elements */
export interface PageStyleCache {
  sheet: { insert: (rule: string) => void; readonly tags: readonly Node[] };
}

export interface CopiedStyles {
  /** The window's own styles go right after this element */
  point: HTMLElement;
  /** There are copied links to wait for */
  waits: boolean;
  /** Settled when the copied links have loaded (or failed) */
  loaded: Promise<void>;
  stop: () => void;
}

function isSheet(node: Node): node is SheetElement {
  if (node.nodeName === 'STYLE') return true;
  if (node.nodeName !== 'LINK') return false;
  return (node as HTMLLinkElement).rel.split(/\s+/).includes('stylesheet');
}

function isStyle(node: Node): node is HTMLStyleElement {
  return node.nodeName === 'STYLE';
}

/** A sheet's rules; none for one that can't be read (not loaded, another origin's) */
function rulesOf(sheet: CSSStyleSheet | null | undefined): ArrayLike<CSSRule> {
  try {
    return sheet?.cssRules ?? [];
  } catch {
    return [];
  }
}

/** Gives `to` the attributes of `from` (or only the one named) */
function syncAttributes(from: Element, to: Element, only?: string) {
  const names = only ? [only] : new Set([...from.getAttributeNames(), ...to.getAttributeNames()]);
  for (const name of names) {
    const value = from.getAttribute(name);
    if (value === null) to.removeAttribute(name);
    else if (to.getAttribute(name) !== value) to.setAttribute(name, value);
  }
}

/** The page's styles added through the object model are announced to these, per cache */
const listeners = new WeakMap<PageStyleCache['sheet'], Set<() => void>>();

/** Runs `listener` after each rule the cache adds; the returned function stops it */
function onInsert(cache: PageStyleCache, listener: () => void): () => void {
  const { sheet } = cache;
  let all = listeners.get(sheet);
  if (!all) {
    const set = (all = new Set());
    listeners.set(sheet, set);
    const insert = sheet.insert;
    sheet.insert = function (this: PageStyleCache['sheet'], rule: string) {
      insert.call(sheet, rule);
      for (const each of set) each();
    };
  }
  const set = all;
  set.add(listener);
  return () => set.delete(listener);
}

/** Copies the page's styles into `to` and keeps them in step until `stop` */
export function copyStyles(from: Document, to: Document, cache?: PageStyleCache): CopiedStyles {
  const copies = new Map<Node, SheetElement>();
  /** The rules an empty style element's copy has, as the page's own objects */
  const copied = new Map<Node, CSSRule[]>();
  const loading: Promise<void>[] = [];
  const point = to.createElement('meta');
  point.setAttribute(POINT_MARK, '');

  /**
   * Brings a style's copy in step: its text, or only the rules added to it. `appended`: the rules
   * are known to have only grown, so the ones copied aren't looked at again
   */
  const refresh = (source: HTMLStyleElement, appended = false) => {
    const copy = copies.get(source) as HTMLStyleElement | undefined;
    if (!copy) return;
    const text = source.textContent ?? '';
    if (text.trim()) {
      copied.delete(source);
      if (copy.textContent !== text) copy.textContent = text;
      return;
    }
    const rules = rulesOf(source.sheet);
    let have = copied.get(source) ?? [];
    let same = have.length <= rules.length;
    for (let i = appended ? Math.max(0, have.length - 1) : 0; same && i < have.length; i++)
      same = have[i] === rules[i];
    if (!copied.has(source) || !same) {
      // A text taken away makes the copy's sheet anew; rules with no text go one by one
      if (copy.textContent) copy.textContent = '';
      else for (let i = copy.sheet?.cssRules.length ?? 0; i > 0; i--) copy.sheet?.deleteRule(i - 1);
      have = [];
      copied.set(source, have);
    }
    const into = copy.sheet;
    for (let i = have.length; i < rules.length; i++) {
      have.push(rules[i]);
      try {
        into?.insertRule(rules[i].cssText, into.cssRules.length);
      } catch {
        // A rule this window can't take: the page has it, the others follow
      }
    }
  };

  /** A sheet switched off in the page is off here */
  const refreshDisabled = (source: SheetElement) => {
    const sheet = source.sheet;
    const copy = copies.get(source)?.sheet;
    if (sheet && copy && copy.disabled !== sheet.disabled) copy.disabled = sheet.disabled;
  };

  const copyOf = (source: SheetElement): SheetElement => {
    const copy = to.createElement(isStyle(source) ? 'style' : 'link') as SheetElement;
    for (const { name, value } of Array.from(source.attributes)) copy.setAttribute(name, value);
    copy.setAttribute(COPY_MARK, '');
    if (!isStyle(source)) {
      const link = copy as HTMLLinkElement;
      // The page's address, whatever the window's own
      link.href = (source as HTMLLinkElement).href;
      loading.push(
        new Promise(resolve => {
          const done = () => {
            refreshDisabled(source);
            resolve();
          };
          link.addEventListener('load', done, { once: true });
          link.addEventListener('error', done, { once: true });
        })
      );
    }
    return copy;
  };

  /** Puts a sheet's copy in the page's order, before the copy that follows it there */
  const place = (source: SheetElement) => {
    if (copies.has(source)) return;
    const copy = copyOf(source);
    let next: Node | null = source.nextSibling;
    while (next && !copies.has(next)) next = next.nextSibling;
    copies.set(source, copy);
    to.head.insertBefore(copy, (next && copies.get(next)) ?? null);
    if (isStyle(source)) refresh(source);
    refreshDisabled(source);
  };
  const drop = (source: Node) => {
    copies.get(source)?.remove();
    copies.delete(source);
    copied.delete(source);
  };

  // From the last, so each copy goes before the one after it
  for (const source of Array.from(from.head.childNodes).filter(isSheet).reverse()) place(source);
  // After the page cache's last element; before any of its elements there's none to be after
  const last = cache?.sheet.tags
    .map(tag => copies.get(tag))
    .filter(copy => !!copy)
    .at(-1);
  if (last) last.after(point);
  else to.head.append(point);

  syncAttributes(from.documentElement, to.documentElement);
  syncAttributes(from.body, to.body, 'class');

  const follow = (records: MutationRecord[]) => {
    for (const record of records) {
      if (record.type === 'childList' && record.target === from.head) {
        for (const node of Array.from(record.removedNodes)) drop(node);
        for (const node of Array.from(record.addedNodes))
          if (isSheet(node) && node.parentNode === from.head) place(node);
        continue;
      }
      let node: Node | null = record.target;
      while (node && node.parentNode !== from.head) node = node.parentNode;
      if (!node || !isSheet(node)) continue;
      const copy = copies.get(node);
      if (record.type !== 'attributes') {
        // A style's text changed (a hot update)
        if (isStyle(node)) refresh(node);
      } else if (record.attributeName === 'href') {
        drop(node);
        place(node);
      } else if (copy && record.attributeName) {
        syncAttributes(node, copy, record.attributeName);
        refreshDisabled(node);
      }
    }
  };
  // The page's own window observes its head (the `from` document is the page's)
  const PageObserver = (from.defaultView ?? window).MutationObserver;
  const headObserver = new PageObserver(follow);
  headObserver.observe(from.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['href', 'media', 'disabled'],
  });
  const offInsert = cache
    ? onInsert(cache, () => {
        // An element the library has just added is copied now, not at the observer's turn
        follow(headObserver.takeRecords());
        const tag = cache.sheet.tags.at(-1);
        if (tag && isStyle(tag)) refresh(tag, true);
      })
    : undefined;
  const rulesTimer = setInterval(() => {
    for (const source of copies.keys()) {
      if (isStyle(source) && !source.textContent?.trim()) refresh(source);
      refreshDisabled(source as SheetElement);
    }
  }, RULES_POLL_MS);
  const rootObserver = new PageObserver(() => {
    syncAttributes(from.documentElement, to.documentElement);
    syncAttributes(from.body, to.body, 'class');
  });
  rootObserver.observe(from.documentElement, { attributes: true });
  rootObserver.observe(from.body, { attributes: true, attributeFilter: ['class'] });

  return {
    point,
    waits: loading.length > 0,
    loaded: Promise.all(loading).then(() => undefined),
    stop() {
      clearInterval(rulesTimer);
      offInsert?.();
      headObserver.disconnect();
      rootObserver.disconnect();
      for (const copy of copies.values()) copy.remove();
      point.remove();
      copies.clear();
      copied.clear();
    },
  };
}

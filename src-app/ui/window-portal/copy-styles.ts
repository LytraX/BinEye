/**
 * A window drawn into wears the page's styles: the style sheets of the page's head (`<style>` and
 * `<link rel="stylesheet">`) are copied into the window's head in their order, and kept in step
 * while it's open (a sheet added, changed or taken away: Vite's hot updates, a tool's styles loaded
 * later). Rules a style library adds through the CSS object model change no element, so the
 * empty style elements' rules are counted now and then. The root element's attributes (the
 * theme's colour scheme) and the body's classes follow the page's too.
 */

const COPY_MARK = 'data-window-portal-copy';
/** How often the rules added through the CSS object model are looked for */
export const RULES_POLL_MS = 1000;

function isSheet(node: Node): node is HTMLStyleElement | HTMLLinkElement {
  if (node.nodeName === 'STYLE') return true;
  if (node.nodeName !== 'LINK') return false;
  return (node as HTMLLinkElement).rel.split(/\s+/).includes('stylesheet');
}

/**
 * A style element's text: its own, or its rules when they were added through the CSS object model
 * (a style library's fast insertion leaves the element empty)
 */
function styleText(style: HTMLStyleElement): string {
  const own = style.textContent ?? '';
  if (own.trim()) return own;
  try {
    const rules = style.sheet?.cssRules;
    return rules ? Array.from(rules, rule => rule.cssText).join('\n') : own;
  } catch {
    return own;
  }
}

function copyOf(source: HTMLStyleElement | HTMLLinkElement, to: Document): HTMLElement {
  const copy = to.createElement(source.nodeName === 'STYLE' ? 'style' : 'link');
  for (const { name, value } of Array.from(source.attributes)) copy.setAttribute(name, value);
  copy.setAttribute(COPY_MARK, '');
  if (source.nodeName === 'STYLE') copy.textContent = styleText(source as HTMLStyleElement);
  // The page's address, whatever the window's own
  else (copy as HTMLLinkElement).href = (source as HTMLLinkElement).href;
  return copy;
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

/** Copies the page's styles into `to` and keeps them in step; the returned function stops it */
export function copyStyles(from: Document, to: Document): () => void {
  const copies = new Map<Node, HTMLElement>();

  /** Puts each sheet's copy in the page's order, before the copy that follows it there */
  const place = (source: HTMLStyleElement | HTMLLinkElement) => {
    let copy = copies.get(source);
    if (!copy) {
      copy = copyOf(source, to);
      copies.set(source, copy);
    }
    let next: Node | null = source.nextSibling;
    while (next && !copies.has(next)) next = next.nextSibling;
    const before = next ? (copies.get(next) ?? null) : null;
    if (copy.nextSibling !== before || copy.parentNode !== to.head)
      to.head.insertBefore(copy, before);
  };
  const drop = (source: Node) => {
    copies.get(source)?.remove();
    copies.delete(source);
  };
  const refresh = (source: HTMLStyleElement) => {
    const copy = copies.get(source);
    if (!copy) return;
    const text = styleText(source);
    if (copy.textContent !== text) copy.textContent = text;
  };

  const sheets = () => Array.from(from.head.childNodes).filter(isSheet);
  // From the last, so each copy goes before the one after it
  for (const source of sheets().reverse()) place(source);

  syncAttributes(from.documentElement, to.documentElement);
  syncAttributes(from.body, to.body, 'class');

  // The page's own window observes its head (the `from` document is the page's)
  const PageObserver = (from.defaultView ?? window).MutationObserver;
  const headObserver = new PageObserver(records => {
    for (const record of records) {
      if (record.type === 'childList' && record.target === from.head) {
        for (const node of Array.from(record.removedNodes)) drop(node);
        for (const node of Array.from(record.addedNodes)) if (isSheet(node)) place(node);
      } else {
        // A style's text changed (a hot update), or a link's address
        let node: Node | null = record.target;
        while (node && node.parentNode !== from.head) node = node.parentNode;
        if (!node || !isSheet(node)) continue;
        if (node.nodeName === 'STYLE') refresh(node as HTMLStyleElement);
        else {
          drop(node);
          place(node);
        }
      }
    }
  });
  headObserver.observe(from.head, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['href', 'media', 'disabled'],
  });
  // The rules of a style element left empty (a style library's fast insertion) change no element
  const counted = new Map<HTMLStyleElement, number>();
  const rulesTimer = setInterval(() => {
    for (const source of copies.keys()) {
      if (source.nodeName !== 'STYLE' || source.textContent?.trim()) continue;
      const style = source as HTMLStyleElement;
      let count = 0;
      try {
        count = style.sheet?.cssRules.length ?? 0;
      } catch {
        continue;
      }
      if (counted.get(style) === count) continue;
      counted.set(style, count);
      refresh(style);
    }
  }, RULES_POLL_MS);
  const rootObserver = new PageObserver(() => {
    syncAttributes(from.documentElement, to.documentElement);
    syncAttributes(from.body, to.body, 'class');
  });
  rootObserver.observe(from.documentElement, { attributes: true });
  rootObserver.observe(from.body, { attributes: true, attributeFilter: ['class'] });

  return () => {
    clearInterval(rulesTimer);
    headObserver.disconnect();
    rootObserver.disconnect();
    for (const copy of copies.values()) copy.remove();
    copies.clear();
  };
}

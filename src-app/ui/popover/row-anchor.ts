/** Keep a live row as the anchor only while some of it is visible in its scroller. */
export function rowAnchor(scroller: HTMLElement, row: HTMLElement) {
  return () => {
    if (!scroller.contains(row)) return null;
    const viewport = scroller.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.bottom <= viewport.top || rect.top >= viewport.bottom) return null;
    return rect;
  };
}

/** Virtual rows move on DOM updates, native rows on scroll, and canvas nodes on transforms. */
export function observeRowAnchor(scroller: HTMLElement, update: () => void) {
  const mutations = new MutationObserver(update);
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
  for (let element: HTMLElement | null = scroller; element; element = element.parentElement) {
    mutations.observe(element, {
      childList: element === scroller,
      subtree: element === scroller,
      attributes: true,
      attributeFilter: ['style'],
    });
    sizes?.observe(element);
  }
  window.addEventListener('scroll', update, true);
  window.addEventListener('resize', update);
  return () => {
    mutations.disconnect();
    sizes?.disconnect();
    window.removeEventListener('scroll', update, true);
    window.removeEventListener('resize', update);
  };
}

/** Freeze the item's position in the scroller, in the scroller's own layout coordinates. */
export function relativeAnchor(root: HTMLElement, item: HTMLElement) {
  const bounds = root.getBoundingClientRect();
  const rect = item.getBoundingClientRect();
  const scale = root.offsetWidth && bounds.width ? bounds.width / root.offsetWidth : 1;
  const left = (rect.left - bounds.left) / scale;
  const right = (bounds.right - rect.right) / scale;
  const top = (rect.top - bounds.top) / scale;
  const height = rect.height / scale;
  return () => {
    const current = root.getBoundingClientRect();
    const zoom = root.offsetWidth && current.width ? current.width / root.offsetWidth : 1;
    return new DOMRect(
      current.left + left * zoom,
      current.top + top * zoom,
      Math.max(0, current.width - (left + right) * zoom),
      height * zoom
    );
  };
}

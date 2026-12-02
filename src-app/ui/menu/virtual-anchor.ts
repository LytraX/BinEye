/** A menu anchor at the position of a pointer event. */
export function virtualAnchor({ x, y }: { x: number; y: number }) {
  return { getBoundingClientRect: () => new DOMRect(x, y, 0, 0) };
}

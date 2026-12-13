/**
 * Whether a right-click is on the empty canvas: its ground, the world layer, or the wires' layer
 * between wires; never a node, a wire, its chip or a port, nor the view bar, the minimap or a
 * notice over the canvas
 */
export function onEmptyCanvas(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const container = target.closest('[data-node-canvas-container]');
  if (!container) return false;
  return (
    target === container ||
    target.matches('[data-node-canvas-edges]') ||
    target.matches('[data-node-canvas-world]')
  );
}

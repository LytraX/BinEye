export const ROW_PORT_SPACING = 16;

export interface RowPortMarker {
  id: string;
  y: number;
  /** A direct marker can be free. Fold markers contain only wired sockets. */
  ports: readonly string[];
  bundle?: true;
}

/**
 * Place measured markers in outline order. The viewport excludes the fixed edge insets,
 * so a socket that enters the viewport has room even when both edges contain bundles.
 */
export function layoutRowPorts(markers: readonly RowPortMarker[], top: number, bottom: number) {
  const above: string[] = [];
  const below: string[] = [];
  const visible: RowPortMarker[] = [];
  const overflow: RowPortMarker[] = [];
  const gather = (marker: RowPortMarker, edge: string[]) => edge.push(...marker.ports);

  for (const marker of markers) {
    if (marker.y < top) {
      gather(marker, above);
      continue;
    }
    if (marker.y > bottom) {
      gather(marker, below);
      continue;
    }
    const last = visible.at(-1);
    if (last && marker.y - last.y < ROW_PORT_SPACING - 0.01) {
      // The visible cell retains its own socket when a fold marker runs out of space.
      if (last.bundle && !marker.bundle) {
        visible.pop();
        overflow.push(last);
      }
      const previous = visible.at(-1);
      if (previous && marker.y - previous.y < ROW_PORT_SPACING - 0.01) {
        overflow.push(marker);
        continue;
      }
    }
    visible.push(marker);
  }
  const first = { id: '~top', y: top - ROW_PORT_SPACING, ports: above, bundle: true } as const;
  const last = { id: '~bottom', y: bottom + ROW_PORT_SPACING, ports: below, bundle: true } as const;
  const foldExtras = new Map<string, string[]>();
  const bundles = overflow.length ? [first, ...visible.filter(marker => marker.bundle), last] : [];
  for (const marker of overflow) {
    if (!marker.ports.length) continue;
    const nearest = bundles.reduce((a, b) =>
      Math.abs(a.y - marker.y) <= Math.abs(b.y - marker.y) ? a : b
    );
    if (nearest === first) gather(marker, above);
    else if (nearest === last) gather(marker, below);
    else {
      const extra = foldExtras.get(nearest.id) ?? [];
      gather(marker, extra);
      foldExtras.set(nearest.id, extra);
    }
  }
  const placed = foldExtras.size
    ? visible.map(marker => {
        const extra = foldExtras.get(marker.id);
        return extra ? { ...marker, ports: [...marker.ports, ...extra] } : marker;
      })
    : visible;
  if (above.length) placed.unshift(first);
  if (below.length) placed.push(last);
  return { markers: placed, overflow: overflow.length };
}

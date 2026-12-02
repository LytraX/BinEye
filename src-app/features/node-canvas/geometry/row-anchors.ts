import { createRef, useMemo } from 'react';
import type { NodeBodyOptions, PortBundle } from '../engine/node-canvas-engine';
import { layoutRowPorts, type RowPortMarker } from './row-port-layout';

/** For a parent-first outline, return the row that represents each row on screen. */
export function visibleRowAnchors(
  rows: Iterable<{ id: string; parent: string | null }>,
  folded: ReadonlySet<string>
) {
  const visible = new Map<string, string>();
  for (const { id, parent } of rows) {
    const owner = parent === null ? undefined : visible.get(parent);
    visible.set(id, owner && (owner !== parent || folded.has(owner)) ? owner : id);
  }
  return visible;
}

export function foldAnchor(row: string) {
  return row + ':fold';
}

export function useRowAnchors(
  visibleRows: ReadonlyMap<string, string>,
  ports: readonly { id: string; row: string }[],
  wired: ReadonlyMap<string, string>,
  fixed: readonly string[],
  viewport: string
) {
  return useMemo(() => {
    const groups = new Map<string, { sockets: string[]; folded: string[] }>();
    const anchors = new Map<string, React.RefObject<HTMLElement | null>>();
    const reserve = (id: string) => anchors.set(id, createRef<HTMLElement>());
    for (const id of fixed) reserve(id);
    for (const owner of visibleRows.values()) {
      if (!groups.has(owner)) groups.set(owner, { sockets: [], folded: [] });
    }
    for (const port of ports) {
      const row = visibleRows.get(port.row);
      const group = row && groups.get(row);
      if (!group) continue;
      if (row === port.row) {
        group.sockets.push(port.id);
        reserve(port.id);
      } else if (wired.has(port.id)) group.folded.push(port.id);
    }
    for (const [row, group] of groups) if (group.folded.length) reserve(foldAnchor(row));

    const layoutPorts: NonNullable<NodeBodyOptions['layoutPorts']> = (geometry, measure) => {
      const bounds = measure(viewport);
      if (!bounds) return [];
      const candidates: RowPortMarker[] = [];
      for (const [row, group] of groups) {
        for (const id of group.sockets) {
          const port = geometry.get(id);
          if (port && anchors.get(id)?.current)
            candidates.push({ id, y: port.y, ports: wired.has(id) ? [id] : [] });
        }
        const id = foldAnchor(row);
        const fold = group.folded.length ? measure(id) : undefined;
        if (fold)
          candidates.push({ id, y: fold.top + fold.height / 2, ports: group.folded, bundle: true });
      }
      const { markers } = layoutRowPorts(candidates, bounds.top, bounds.top + bounds.height);
      for (const { id } of ports) {
        const port = geometry.get(id);
        if (port) port.hidden = true;
      }
      const bundles: PortBundle[] = [];
      for (const marker of markers) {
        if (marker.bundle) {
          for (const id of marker.ports) {
            const port = geometry.get(id);
            if (port) port.y = marker.y;
          }
          bundles.push(marker);
        } else {
          const port = geometry.get(marker.id);
          if (port) port.hidden = false;
        }
      }
      return bundles;
    };
    return { anchors, layoutPorts };
  }, [fixed, ports, visibleRows, viewport, wired]);
}

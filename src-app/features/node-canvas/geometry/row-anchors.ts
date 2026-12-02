import { createRef, useMemo } from 'react';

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

/**
 * Assign each port to its closest visible row. Offsets distinguish the ports sharing that row
 * while their ids and connections stay fixed.
 */
export function useRowAnchors(
  visibleRows: ReadonlyMap<string, string>,
  ports: readonly { id: string; row: string }[],
  fixed: readonly string[],
  horizontalCapacity?: number
) {
  return useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const port of ports) {
      const row = visibleRows.get(port.row);
      if (row === undefined) continue;
      const group = groups.get(row) ?? [];
      group.push(port.id);
      groups.set(row, group);
    }
    const anchors = new Map<string, React.RefObject<HTMLElement | null>>();
    for (const id of [...groups.keys(), ...fixed]) anchors.set(id, createRef<HTMLElement>());
    const positions = new Map<
      string,
      { anchorId: string; anchorOffset: { x: number; y: number }; hidden?: boolean }
    >();
    for (const [anchorId, group] of groups) {
      group.forEach((port, i) => {
        if (horizontalCapacity) {
          const visible = Math.min(horizontalCapacity, group.length);
          positions.set(port, {
            anchorId,
            anchorOffset: { x: (Math.min(i + 1, visible) - visible) * 16, y: 0 },
            hidden: i >= visible,
          });
          return;
        }
        const lane = Math.floor(i / 3);
        const inLane = Math.min(3, group.length - lane * 3);
        positions.set(port, {
          anchorId,
          anchorOffset: { x: -lane * 10, y: ((i % 3) - (inLane - 1) / 2) * 9 },
        });
      });
    }
    return { anchors, positions, groups };
  }, [visibleRows, ports, fixed, horizontalCapacity]);
}

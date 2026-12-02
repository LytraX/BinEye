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

const STACK_LIMIT = 3;

/** Keep every wire anchored to its visible row. Overflow sockets share the last stack position. */
export function useRowAnchors(
  visibleRows: ReadonlyMap<string, string>,
  ports: readonly { id: string; row: string; offset: number }[],
  fixed: readonly string[],
  folded: ReadonlySet<string>
) {
  return useMemo(() => {
    const groups = new Map<string, (typeof ports)[number][]>();
    for (const port of ports) {
      const row = visibleRows.get(port.row);
      if (row === undefined) continue;
      const group = groups.get(row) ?? [];
      group.push(port);
      groups.set(row, group);
    }
    const anchors = new Map<string, React.RefObject<HTMLElement | null>>();
    for (const id of [...groups.keys(), ...fixed]) anchors.set(id, createRef<HTMLElement>());
    const positions = new Map<
      string,
      {
        anchorId: string;
        anchorVerticalAlign: 'top';
        anchorOffset: { x: number; y: number };
        hidden: boolean;
      }
    >();
    const stacks = new Map<string, { visible: number; overflow: number }>();
    for (const [anchorId, group] of groups) {
      const stacked = folded.has(anchorId) && group.some(port => port.row !== anchorId);
      if (stacked)
        stacks.set(anchorId, {
          visible: Math.min(group.length, STACK_LIMIT),
          overflow: Math.max(0, group.length - STACK_LIMIT),
        });
      group.forEach((port, i) => {
        positions.set(port.id, {
          anchorId,
          anchorVerticalAlign: 'top',
          anchorOffset: { x: 0, y: stacked ? 9 + Math.min(i, STACK_LIMIT - 1) * 16 : port.offset },
          hidden: stacked && i >= STACK_LIMIT,
        });
      });
    }
    return { anchors, positions, stacks };
  }, [visibleRows, ports, fixed, folded]);
}

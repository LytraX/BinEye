import { createRef, useCallback, useLayoutEffect, useMemo, useState } from 'react';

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

export const ROW_STACK_LIMIT = 3;

export function rowStackAnchor(row: string, index: number) {
  return row + ':stack:' + index;
}

export function viewportStackAnchor(edge: 'top' | 'bottom', index: number) {
  return rowStackAnchor('~' + edge, index);
}

/** Fold wires onto measured stack markers, keeping the visible row's own free cells in place. */
export function useRowAnchors(
  visibleRows: ReadonlyMap<string, string>,
  ports: readonly { id: string; row: string }[],
  wired: ReadonlyMap<string, string>,
  fixed: readonly string[],
  viewport: string
) {
  const { anchors, home, stacks } = useMemo(() => {
    const groups = new Map<string, string[]>();
    const home = new Map<string, { anchorId: string; hidden?: boolean }>();
    const anchors = new Map<string, React.RefObject<HTMLElement | null>>();
    const stacks = new Map<string, { visible: number; overflow: number }>();
    const reserve = (id: string) => anchors.set(id, createRef<HTMLElement>());
    for (const id of fixed) reserve(id);
    for (const edge of ['top', 'bottom'] as const) {
      for (let i = 0; i < ROW_STACK_LIMIT; i++) reserve(viewportStackAnchor(edge, i));
    }
    for (const port of ports) {
      const row = visibleRows.get(port.row);
      if (row === undefined) continue;
      if (row === port.row) {
        home.set(port.id, { anchorId: port.id });
        reserve(port.id);
      } else if (wired.has(port.id)) {
        const group = groups.get(row) ?? [];
        group.push(port.id);
        groups.set(row, group);
      } else {
        home.set(port.id, { anchorId: port.id, hidden: true });
      }
    }
    for (const [row, group] of groups) {
      const visible = Math.min(group.length, ROW_STACK_LIMIT);
      stacks.set(row, { visible, overflow: group.length - visible });
      for (let i = 0; i < visible; i++) reserve(rowStackAnchor(row, i));
      group.forEach((id, i) => {
        home.set(id, {
          anchorId: rowStackAnchor(row, Math.min(i, visible - 1)),
          hidden: i >= visible,
        });
      });
    }
    return { anchors, home, stacks };
  }, [fixed, ports, visibleRows, wired]);

  const [outside, setOutside] = useState('');
  const measure = useCallback(() => {
    const bounds = anchors.get(viewport)?.current?.getBoundingClientRect();
    if (!bounds?.height) return;
    const displaced: string[] = [];
    for (const [port, { anchorId, hidden }] of home) {
      if (hidden && !wired.has(port)) continue;
      const rect = anchors.get(anchorId)?.current?.getBoundingClientRect();
      if (!rect) continue;
      const center = rect.top + rect.height / 2;
      if (center < bounds.top) displaced.push('top:' + port);
      if (center >= bounds.bottom) displaced.push('bottom:' + port);
    }
    setOutside(displaced.join(' '));
  }, [anchors, home, viewport, wired]);

  useLayoutEffect(() => {
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    for (const ref of anchors.values()) {
      if (ref.current) observer.observe(ref.current);
    }
    const list = anchors.get(viewport)?.current;
    if (list) for (const row of list.children) observer.observe(row);
    return () => observer.disconnect();
  }, [anchors, measure, viewport]);

  const { positions, edgeStacks } = useMemo(() => {
    const positions = new Map(home);
    const edgeStacks = { top: 0, bottom: 0 };
    for (const entry of outside.split(' ')) {
      if (!entry) continue;
      const split = entry.indexOf(':');
      const edge = entry.slice(0, split) as keyof typeof edgeStacks;
      const id = entry.slice(split + 1);
      const position = home.get(id);
      if (!position) continue;
      if (!wired.has(id)) {
        positions.set(id, { ...position, hidden: true });
        continue;
      }
      const index = edgeStacks[edge]++;
      positions.set(id, {
        anchorId: viewportStackAnchor(edge, Math.min(index, ROW_STACK_LIMIT - 1)),
        hidden: index >= ROW_STACK_LIMIT,
      });
    }
    return { positions, edgeStacks };
  }, [home, outside, wired]);

  return { anchors, positions, stacks, edgeStacks, measure };
}

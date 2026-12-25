/**
 * Where a tab dragged over a sidebar's window goes (node-canvas/README.md, "Panes"): between the tabs of
 * a pane's strip, which the strip shows; into another pane, over its middle; or into a pane of its
 * own, near an edge. For those the overlay covers what the pane would, from the same layout that the
 * drop makes.
 */
import { useMemo, useState, type RefObject } from 'react';
import type { Point } from '@shared/domain/geometry';
import { layers } from '@ui/layers';
import type { TabDrop, TabDropZone } from '@ui/tab-strip';
import { edgeAt, paneArea, paneOf, panesFit, type PaneArea } from './panes';
import type { SidebarTabs } from './sidebar-store';
import styles from './monitor-sidebar.module.scss';

interface PaneDrop {
  drop: TabDrop;
  /** What the overlay covers, in the panes' box */
  area?: PaneArea;
}

/** Where the tab is already: letting it go changes nothing */
const OWN_PLACE: PaneDrop = { drop: {} };

const isIn = ({ x, y }: Point, box: DOMRect): boolean =>
  x >= box.left && x < box.right && y >= box.top && y < box.bottom;

function dropAt<Mode extends string>(
  box: HTMLElement,
  tabs: SidebarTabs<Mode>,
  id: string,
  at: Point
): PaneDrop | null {
  const pane = [...box.querySelectorAll<HTMLElement>('[data-monitor-sidebar-pane]')].find(el =>
    isIn(at, el.getBoundingClientRect())
  );
  const content = pane?.querySelector('[data-monitor-sidebar-body]')?.getBoundingClientRect();
  if (!pane || !content) return null;
  const to = Number(pane.dataset.monitorSidebarPane);
  if (at.y < content.top)
    return {
      drop: {
        strip: pane.querySelector('[data-tab-strip]'),
        drop: index => tabs.place(id, to, index),
      },
    };

  const { layout, panes } = tabs.state;
  const size = { width: box.clientWidth, height: box.clientHeight };
  const part = {
    x: (at.x - content.left) / content.width,
    y: (at.y - content.top) / content.height,
  };
  const edge = edgeAt(part, tabs.edgesFor(id, to));
  if (edge) {
    const next = tabs.atEdge(id, to, edge);
    if (!next || !panesFit(next.layout.panes.length, next.layout.stacked, size)) return null;
    if (next.layout === layout) return OWN_PLACE;
    return {
      drop: { drop: () => tabs.dropAtEdge(id, to, edge) },
      area: paneArea(next.layout, next.made, size),
    };
  }
  if (paneOf(panes, id) === to) return OWN_PLACE;
  return { drop: { drop: () => tabs.place(id, to) }, area: paneArea(layout, to, size) };
}

const sameArea = (a: PaneArea | null, b: PaneArea | null): boolean =>
  a?.left === b?.left && a?.top === b?.top && a?.width === b?.width && a?.height === b?.height;

/** The panes of `box` as places for a dragged tab, and the overlay over the one under the pointer */
export function usePaneDrop<Mode extends string>(
  box: RefObject<HTMLElement | null>,
  tabs: SidebarTabs<Mode>
) {
  const [area, setArea] = useState<PaneArea | null>(null);
  const zone = useMemo<TabDropZone>(
    () => ({
      over(id, at) {
        const found = box.current && dropAt(box.current, tabs, id, at);
        const next = found?.area ?? null;
        setArea(was => (sameArea(was, next) ? was : next));
        return found && found.drop;
      },
      end: () => setArea(null),
    }),
    [box, tabs]
  );
  const overlay = area && (
    <div
      className={styles.dropArea}
      style={{ ...area, zIndex: layers.dragCover }}
      data-monitor-sidebar-drop
    />
  );
  return { zone, overlay };
}

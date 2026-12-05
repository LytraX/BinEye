/**
 * One monitor in two places (UI.md, "One monitor in two places"): each monitor's bar and body are
 * one component (`<Kind>MonitorView`), drawn in its node on the canvas and in the monitor sidebar.
 * - **The node** keeps its frame, its ports, its corner handle and the drag target; it gives the
 *   view its size (the corner's), the bar's ref its input port is anchored to, and the corner
 *   handle drawn in the body's corner.
 * - **The sidebar** gives the view its measured content box, `resizing` while that box changes,
 *   and a `viewKey`: the tab's reading position is kept under it while the tab stays open and the
 *   value is the same (`useReadingAnchor`).
 * The monitor's settings are the node's, changed through the sheet's actions from either place;
 * a view's scroll, selection, hover, menus and focus are its own.
 */
import React, { useEffect, useState, type ReactNode } from 'react';
import styles from './bm-node.module.scss';

export interface MonitorViewSize {
  /** The body's width: the node's (its border inside it), or the sidebar's box */
  width: number;
  /** The body's height, its bar included */
  height: number;
  /** The size is changing (a corner drag, the sidebar's edge): reads wait for it to settle */
  resizing: boolean;
}

export interface MonitorViewProps<N> {
  node: N;
  /** Where it's drawn: in its node on the canvas, or in the sidebar */
  place: 'node' | 'sidebar';
  size: MonitorViewSize;
  /** The bar's element: the node anchors its input's port to it */
  barRef?: React.RefObject<HTMLDivElement | null>;
  /** The node's corner handle, drawn in the body's corner */
  corner?: ReactNode;
  /** The sidebar tab's key, for its reading position */
  viewKey?: string;
}

/** The node's corner handle */
export function CornerHandle({
  title,
  onMouseDown,
}: {
  title: string;
  onMouseDown: (e: React.MouseEvent) => void;
}) {
  return <span className={styles.resize} title={title} onMouseDown={onMouseDown} />;
}

const anchors = new Map<string, { value: string | undefined; anchor: unknown }>();

/**
 * A view's reading position (its first row, its scroll): its own state, and in a sidebar tab
 * kept under `viewKey` while the tab stays open, given back when the tab is shown again with the
 * same value (`value`: the value's key in the engine)
 */
export function useReadingAnchor<T>(
  viewKey: string | undefined,
  value: string | undefined,
  initial: T
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [anchor, setAnchor] = useState<T>(() => {
    const kept = viewKey ? anchors.get(viewKey) : undefined;
    return kept && kept.value === value ? (kept.anchor as T) : initial;
  });
  useEffect(() => {
    if (viewKey) anchors.set(viewKey, { value, anchor });
  }, [viewKey, value, anchor]);
  return [anchor, setAnchor];
}

/** The reading positions of the tabs that are no longer open go */
export function keepReadingAnchors(open: (viewKey: string) => boolean): void {
  for (const key of [...anchors.keys()]) if (!open(key)) anchors.delete(key);
}

import { hintProps } from '@ui/controls/hint-tooltip';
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
import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MONITOR_IN, type BmEdge } from '@shared/tools/bitsmixer/projection/sheet';
import { engineEndOf } from '@/bitsmixer/engine/graph-glue';
import { missingInput, wireIsEmpty } from '@/bitsmixer/stores/ports';
import {
  outputTypeOf,
  sourceBeforeConverter,
  wiredSource,
} from '@shared/tools/bitsmixer/edit/wires';
import { useShallow } from 'zustand/react/shallow';
import { useSheetStore, type SheetState } from '@/bitsmixer/stores/sheet-store';
import styles from './bm-node.module.scss';

export interface MonitorViewSize {
  /** The body's width: the node's (its border inside it), or the sidebar's box */
  width: number;
  /** The body's height, its bar included */
  height: number;
  /** The size is changing (a corner drag, the sidebar's edge): reads wait for it to settle */
  resizing: boolean;
}

export interface MonitorViewProps<N, S = never> {
  node: N;
  /** Where it's drawn: in its node on the canvas, or in the sidebar */
  place: 'node' | 'sidebar' | 'slot';
  /** Receiving end of the wire, when the view is drawn outside its own monitor. */
  input?: BmEdge['to'];
  /** Whether this view can read its input. */
  visible?: boolean;
  /** Settings and their write path, when the enclosing surface owns them. */
  settings?: MonitorSettings<S>;
  size: MonitorViewSize;
  /** The bar's element: the node anchors its input's port to it */
  barRef?: React.RefObject<HTMLDivElement | null>;
  /** The node's corner handle, drawn in the body's corner */
  corner?: ReactNode;
  /** The sidebar tab's key, for its reading position */
  viewKey?: string;
}

export interface MonitorSettings<T> {
  value: T;
  set: (change: Partial<T>) => void;
  readOnly?: boolean;
}

export function useMonitorInput(id: string, input?: BmEdge['to'], visible = true) {
  // One walk of the wire per change of the sheet, its fields compared one by one
  const end = useSheetStore(useShallow(s => monitorEnd(s, id, input)));
  return { ...end, noInput: !visible || end.noInput };
}

/** What a view reads at the end of the wire into it: from its input, else its own `MONITOR_IN` */
function monitorEnd(s: SheetState, id: string, input?: BmEdge['to']) {
  const node = input?.node ?? id;
  const port = input?.port ?? MONITOR_IN;
  const edge = s.edges.find(e => e.to.node === node && e.to.port === port);
  // The monitor itself reads the value before its wire's converter
  const wire = (input ? wiredSource : sourceBeforeConverter)(s, { node, port });
  const sourcePort = wire && !wire.first ? wire.port : undefined;
  if (input) {
    return {
      edge,
      noInput: wireIsEmpty(s, { node, port }),
      endNode: wire?.resultId ?? null,
      endPort: wire?.port,
      sourcePort,
      type: wire?.type,
    };
  }
  const end = edge ? engineEndOf(s, edge.from) : null;
  return {
    edge,
    noInput: missingInput(s, id) !== null,
    endNode: end?.node ?? null,
    endPort: end?.port,
    sourcePort,
    type: edge ? outputTypeOf(s, edge.from) : undefined,
  };
}

/** The node's corner handle */
export function CornerHandle({
  title,
  onMouseDown,
}: {
  title: string;
  onMouseDown: (e: React.MouseEvent) => void;
}) {
  return (
    <span
      data-node-control
      className={styles.resize}
      data-export="skip"
      aria-label={title}
      {...hintProps({ help: title })}
      onMouseDown={onMouseDown}
    />
  );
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

/**
 * The reading position of a view that the browser scrolls, whose element loses it with its tab: read off
 * the page as the view goes, and put back when the tab is drawn again
 */
export function useKeptPlace<T>(
  viewKey: string | undefined,
  read: () => T,
  putBack: (place: T) => void
): void {
  const latest = useRef({ read, putBack });
  latest.current = { read, putBack };
  useLayoutEffect(() => {
    if (!viewKey) return;
    const kept = anchors.get(viewKey);
    if (kept) latest.current.putBack(kept.anchor as T);
    return () => void anchors.set(viewKey, { value: undefined, anchor: latest.current.read() });
  }, [viewKey]);
}

/** The reading positions of the tabs that are no longer open go */
export function keepReadingAnchors(open: (viewKey: string) => boolean): void {
  for (const key of [...anchors.keys()]) if (!open(key)) anchors.delete(key);
}

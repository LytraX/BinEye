/**
 * The panes of a sidebar's own window (node-canvas/README.md, "Panes"): one to four in a single
 * direction, each with the tabs of a sidebar (tab-model.ts) and its own lock. Pure functions over
 * the layout, which is the window's, and over a sheet's tabs in the panes.
 * - A pane is known by its number, not by its place in the row, and a number isn't used again: the pane
 *   that gets a closed one's tabs keeps its number (`had`). So what is stored of the other sheets, and
 *   of other documents, stays right as it is.
 * - A monitor is in one pane at most.
 */
import type { Point } from '@shared/domain/geometry';
import { isPlainObject } from '@shared/utils/object';
import {
  chooseTab,
  closeTab,
  heldTab,
  insertedAt,
  mergedTabs,
  NO_TABS,
  sameTabs,
  showTab,
  tabOrder,
  unlockTabs,
  type SheetTabs,
} from './tab-model';

export const PANES_MAX = 4;
/** The least size of a pane, in CSS pixels, while the window has the room */
export const PANE_LEAST = { width: 220, height: 160 } as const;

/** The closed panes a pane is known to have the tabs of, beside the original one */
const HAD_MAX = 50;

export interface Pane {
  id: number;
  /** The numbers of the closed panes whose tabs it got */
  had?: number[];
  /** Its part of the window, against the other panes' */
  share: number;
}

export interface PaneLayout {
  /** The panes are one above the other, not side by side */
  stacked: boolean;
  /** At least one */
  panes: readonly Pane[];
}

export const PANE_EDGES = ['left', 'right', 'top', 'bottom'] as const;
export type PaneEdge = (typeof PANE_EDGES)[number];

export interface PaneArea {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A layout with a pane made in it, and its number */
export interface MadePane {
  layout: PaneLayout;
  made: number;
}

/** A sheet's tabs in the panes that have any, by the pane's number */
export type SheetPanes = Readonly<Record<number, SheetTabs>>;

/**
 * The pane of each pinned monitor, while there's more than one. One not here was pinned in the only pane
 * there was: it's where that one's tabs are now
 */
export type PanePlaces = Readonly<Record<string, number>>;

/** The first pane there ever is. An only one has this number, or got its tabs (`had`) */
const ORIGINAL = 1;

export const ONE_PANE: PaneLayout = { stacked: false, panes: [{ id: ORIGINAL, share: 1 }] };

/** Stored panes read: none for anything that isn't one to four panes, which is one pane then */
export function readPanes(value: unknown): Pane[] {
  if (!Array.isArray(value) || value.length > PANES_MAX) return [];
  const panes = value.flatMap((pane: unknown) => {
    if (!isPlainObject(pane) || !isPaneId(pane.id) || !isShare(pane.share)) return [];
    const had = Array.isArray(pane.had) ? pane.had.filter(isPaneId) : [];
    return [{ id: pane.id, share: pane.share, ...(had.length && { had }) }];
  });
  return new Set(panes.map(pane => pane.id)).size === value.length ? panes : [];
}

const isPaneId = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 1;

const isShare = (value: unknown): value is number =>
  typeof value === 'number' && value > 0 && value <= 1;

/** The stored panes of a sheet's pins read; what isn't one is left out */
export function readPlaces(value: unknown): PanePlaces {
  if (!isPlainObject(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, number] => isPaneId(entry[1]))
  );
}

/** The pane a stored one is now: its own, the one that got its tabs, else the first */
export function paneAt({ panes }: PaneLayout, place = ORIGINAL): number {
  const is = ({ id, had }: Pane) => id === place || had?.includes(place);
  return (panes.find(is) ?? panes[0]).id;
}

export function tabsIn(panes: SheetPanes, pane: number): SheetTabs {
  return panes[pane] ?? NO_TABS;
}

/** The pane a monitor has its tab in */
export function paneOf(panes: SheetPanes, id: string): number | undefined {
  for (const [pane, tabs] of Object.entries(panes))
    if (tabs.pinned.includes(id) || tabs.temporary === id) return Number(pane);
  return undefined;
}

/** Every pane's tabs */
export function allTabs(panes: SheetPanes): string[] {
  return Object.values(panes).flatMap(tabOrder);
}

export function mapPanes(panes: SheetPanes, change: (tabs: SheetTabs) => SheetTabs): SheetPanes {
  return Object.fromEntries(Object.entries(panes).map(([pane, tabs]) => [pane, change(tabs)]));
}

export function samePanes(a: SheetPanes, b: SheetPanes): boolean {
  if (a === b) return true;
  const ids = new Set([...Object.keys(a), ...Object.keys(b)].map(Number));
  return [...ids].every(id => sameTabs(tabsIn(a, id), tabsIn(b, id)));
}

/** A pane made after `from`, or before it, with half of its room; all in the direction asked for */
export function splitLayout(
  { panes }: PaneLayout,
  from: number,
  stacked: boolean,
  before = false
): MadePane {
  const made = Math.max(...panes.flatMap(pane => [pane.id, ...(pane.had ?? [])])) + 1;
  const split = panes.flatMap(pane => {
    if (pane.id !== from) return [pane];
    const share = pane.share / 2;
    const both = [
      { ...pane, share },
      { id: made, share },
    ];
    return before ? both.reverse() : both;
  });
  return { layout: { stacked, panes: split }, made };
}

/** Whether a new pane at this edge has the panes one above the other, and comes before the one there */
const sideOf = (edge: PaneEdge) => ({
  stacked: edge === 'top' || edge === 'bottom',
  before: edge === 'left' || edge === 'top',
});

/** The edges where a dropped tab makes a pane, `count` being the panes there are then */
export function edgesFor({ stacked }: PaneLayout, count: number): readonly PaneEdge[] {
  return PANE_EDGES.filter(edge => count <= 2 || sideOf(edge).stacked === stacked);
}

/** The one of these edges that a point is at, as parts of the pane's content: its outer quarter */
export function edgeAt({ x, y }: Point, edges: readonly PaneEdge[]): PaneEdge | undefined {
  const away = { left: x, right: 1 - x, top: y, bottom: 1 - y };
  return edges.filter(edge => away[edge] < 0.25).sort((a, b) => away[a] - away[b])[0];
}

/**
 * The panes once a tab of `from` is dropped at an edge of `to`: a new pane has half of the room
 * there. `alone`: it's the only tab `from` has, whose own pane goes there then, and its old room to
 * the pane that a closed one's goes to; turned, the two are the same size. The same layout where the
 * pane is already, null where there can't be another
 */
export function edgeLayout(
  layout: PaneLayout,
  { from, to, edge, alone }: { from: number; to: number; edge: PaneEdge; alone: boolean }
): MadePane | null {
  const { panes } = layout;
  const { stacked, before } = sideOf(edge);
  const count = alone ? panes.length : panes.length + 1;
  if (count > PANES_MAX || !edgesFor(layout, count).includes(edge)) return null;
  if (!alone) return splitLayout(layout, to, stacked, before);
  const gone = panes.find(pane => pane.id === from);
  if (!gone || from === to) return null;
  const heir = heirOf(layout, from);
  const next = panes.flatMap(pane => {
    if (pane === gone) return [];
    const half = pane.id === to ? pane.share / 2 : 0;
    const kept = { ...pane, share: pane.share - half + (pane.id === heir ? gone.share : 0) };
    if (!half) return [kept];
    const moved = { ...gone, share: half };
    return before ? [moved, kept] : [kept, moved];
  });
  if (stacked !== layout.stacked)
    return { layout: equalLayout({ stacked, panes: next }), made: from };
  const same = next.every(({ id }, i) => id === panes[i].id);
  return { layout: same ? layout : { stacked, panes: next }, made: from };
}

/** Where a pane is in a box of this size, in CSS pixels from its corner */
export function paneArea(
  layout: PaneLayout,
  pane: number,
  { width, height }: { width: number; height: number }
): PaneArea {
  const sizes = paneSizes(layout, layout.stacked ? height : width);
  const at = layout.panes.findIndex(({ id }) => id === pane);
  const start = sizes.slice(0, at).reduce((sum, size) => sum + size, 0);
  return layout.stacked
    ? { left: 0, top: start, width, height: sizes[at] }
    : { left: start, top: 0, width: sizes[at], height };
}

/** The pane that gets a gone one's tabs and room: the one before it, or after the first */
export function heirOf({ panes }: PaneLayout, from: number): number | undefined {
  const at = panes.findIndex(pane => pane.id === from);
  return at < 0 ? undefined : (panes[at - 1] ?? panes[at + 1])?.id;
}

export function closedLayout(layout: PaneLayout, from: number, into: number): PaneLayout {
  const gone = layout.panes.find(pane => pane.id === from);
  if (!gone) return layout;
  const panes = layout.panes
    .filter(pane => pane !== gone)
    .map(pane => {
      if (pane.id !== into) return pane;
      const had = [...(pane.had ?? []), ...(gone.had ?? []), from].sort((a, b) => a - b);
      const known = had.filter((id, i) => id === ORIGINAL || i >= had.length - HAD_MAX);
      return { ...pane, share: pane.share + gone.share, had: known };
    });
  return panes.length === 1
    ? { ...ONE_PANE, panes: [{ ...panes[0], share: 1 }] }
    : { ...layout, panes };
}

/**
 * The tabs of pane `from` put with those of `into`, in the panes' order. What `into` shows and its
 * lock stay; it keeps its temporary tab too, so the other's is pinned
 */
export function joinedPanes(
  { panes: order }: PaneLayout,
  panes: SheetPanes,
  from: number,
  into: number
): SheetPanes {
  const { [from]: moved = NO_TABS, ...rest } = panes;
  const kept = tabsIn(panes, into);
  if (!tabOrder(moved).length) return rest;
  if (!tabOrder(kept).length) return { ...rest, [into]: moved };
  const pinned =
    kept.temporary === null || moved.temporary === null
      ? moved.pinned
      : [...moved.pinned, moved.temporary];
  const first = order.findIndex(p => p.id === from) < order.findIndex(p => p.id === into);
  return {
    ...rest,
    [into]: {
      ...kept,
      pinned: first ? [...pinned, ...kept.pinned] : [...kept.pinned, ...pinned],
      temporary: kept.temporary ?? moved.temporary,
    },
  };
}

/** A tab taken out of its pane, and the pane's lock with it when that holds it */
function takenTab(tabs: SheetTabs, id: string): { left: SheetTabs; locked: boolean } {
  const locked = tabs.locked && (heldTab(tabs) ?? tabs.active) === id;
  return { left: closeTab(locked ? unlockTabs(tabs) : tabs, id), locked };
}

/**
 * A tab taken to another pane, `at` a place among the pinned ones there or last: pinned, and shown; its
 * lock goes along, and one there holds it
 */
export function movedTab(panes: SheetPanes, id: string, to: number, at = Infinity): SheetPanes {
  const from = paneOf(panes, id);
  if (from === undefined || from === to) return panes;
  const there = tabsIn(panes, to);
  const { left, locked } = takenTab(tabsIn(panes, from), id);
  return {
    ...panes,
    [from]: left,
    [to]: showTab(
      {
        ...there,
        pinned: insertedAt(there.pinned, id, at),
        locked: there.locked || locked,
      },
      id
    ),
  };
}

/** What the reader did in the panes while a sheet's stored pins were read (`mergedTabs`) */
export interface PaneAsks {
  asked: ReadonlySet<number>;
  locks: ReadonlyMap<number, boolean>;
}

/**
 * A sheet's stored tabs, and the ones made while they were read, pane by pane. A monitor in one pane
 * there and in another here stays where the reader pinned it; one only selected meanwhile is shown in
 * the pane it's stored in
 */
export function mergedPanes(
  { panes: order }: PaneLayout,
  stored: SheetPanes,
  made: SheetPanes,
  { asked, locks }: PaneAsks
): SheetPanes {
  const elsewhere = (panes: SheetPanes, pane: number, id: string) =>
    order.some(other => other.id !== pane && tabsIn(panes, other.id).pinned.includes(id));
  const chosen: { id: string; by: number }[] = [];
  const moved = new Set<string>();
  const left = new Map<number, SheetTabs>();
  for (const { id: pane } of order) {
    let was = tabsIn(stored, pane);
    for (const id of was.pinned) {
      if (!elsewhere(made, pane, id)) continue;
      const taken = takenTab(was, id);
      if (taken.locked) moved.add(id);
      was = taken.left;
    }
    left.set(pane, was);
  }
  const merged: Record<number, SheetTabs> = {};
  for (const { id: pane } of order) {
    let now = tabsIn(made, pane);
    const { temporary } = now;
    if (temporary !== null && elsewhere(stored, pane, temporary)) {
      if (now.active === temporary) chosen.push({ id: temporary, by: pane });
      now = closeTab(now, temporary);
    }
    const held = now.active !== null && moved.has(now.active) ? true : undefined;
    const lock = locks.get(pane) ?? held;
    merged[pane] = mergedTabs(left.get(pane) ?? NO_TABS, now, asked.has(pane), lock);
  }
  for (const { id, by } of chosen) {
    const pane = paneOf(merged, id);
    if (pane !== undefined && (asked.has(by) || !merged[pane].locked))
      merged[pane] = chooseTab(merged[pane], id);
  }
  return merged;
}

/** Whether `count` panes fit in a window's content, none below its least size */
export function panesFit(
  count: number,
  stacked: boolean,
  box: { width: number; height: number }
): boolean {
  return stacked ? box.height >= count * PANE_LEAST.height : box.width >= count * PANE_LEAST.width;
}

/**
 * Each pane's size out of `total`, as the style sheet's flex rules give it: by the shares, none below
 * its least size, or all the same where that doesn't fit
 */
export function paneSizes({ stacked, panes }: PaneLayout, total: number): number[] {
  const least = Math.min(PANE_LEAST[stacked ? 'height' : 'width'], total / panes.length);
  const held = new Set<Pane>();
  for (;;) {
    const free = panes.filter(pane => !held.has(pane));
    const room = total - held.size * least;
    const shares = free.reduce((sum, pane) => sum + pane.share, 0);
    const small = free.filter(pane => (room * pane.share) / shares < least);
    if (!small.length || small.length === free.length)
      return panes.map(pane =>
        held.has(pane) || small.length ? least : (room * pane.share) / shares
      );
    for (const pane of small) held.add(pane);
  }
}

/**
 * The pane at `at` given `size` of the two it and the next one have: the others stay as they are, and
 * so do the shares when that is the size it has, which can be another one than its share in a small
 * window
 */
export function resizedLayout(
  layout: PaneLayout,
  sizes: readonly number[],
  at: number,
  size: number
): PaneLayout {
  if (Math.round(size) === Math.round(sizes[at])) return layout;
  const next = [...sizes];
  next[at] = size;
  next[at + 1] = sizes[at] + sizes[at + 1] - size;
  const total = sizes.reduce((sum, n) => sum + n, 0);
  if (!(total > 0)) return layout;
  return { ...layout, panes: layout.panes.map((pane, i) => ({ ...pane, share: next[i] / total })) };
}

export function equalLayout(layout: PaneLayout): PaneLayout {
  const share = 1 / layout.panes.length;
  return { ...layout, panes: layout.panes.map(pane => ({ ...pane, share })) };
}

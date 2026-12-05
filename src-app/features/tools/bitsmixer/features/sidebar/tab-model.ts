/**
 * The monitor sidebar's tabs on one sheet (UI.md, "The monitor sidebar"): pure functions over
 * `SheetTabs`, the state the sidebar store keeps per document sheet.
 * - The tabs are the pinned monitors, in the order they were pinned, then the one temporary tab
 *   (its title in italics), which a new choice replaces.
 * - Choosing one monitor (a selection of exactly one, or *Show in sidebar*) activates its pinned
 *   tab, or its temporary tab, or makes it the temporary tab.
 * - Pinning moves the temporary tab to the end of the pinned ones; unpinning makes a pinned tab
 *   the temporary one (replacing the one there was), active.
 * - Closing a tab activates the one to its right, else the one to its left, else none.
 * - A tab whose monitor is gone (deleted, or never there: a stored pin) is dropped as a close is.
 */

export interface SheetTabs {
  /** The pinned monitors' ids, in pin order */
  readonly pinned: readonly string[];
  /** The temporary tab's monitor, never a pinned one */
  readonly temporary: string | null;
  /** The active tab's monitor: a pinned one, the temporary one, or none */
  readonly active: string | null;
}

export const NO_TABS: SheetTabs = { pinned: [], temporary: null, active: null };

/** The tabs in the strip's order */
export function tabOrder(s: SheetTabs): string[] {
  return s.temporary !== null ? [...s.pinned, s.temporary] : [...s.pinned];
}

export function hasTab(s: SheetTabs, id: string): boolean {
  return s.temporary === id || s.pinned.includes(id);
}

/** One monitor chosen: its pinned tab active, or it becomes (or stays) the temporary tab */
export function chooseTab(s: SheetTabs, id: string): SheetTabs {
  if (s.pinned.includes(id) || s.temporary === id) {
    return s.active === id ? s : { ...s, active: id };
  }
  return { ...s, temporary: id, active: id };
}

/** The temporary tab pinned: it goes to the end of the pinned tabs, and stays active if it was */
export function pinTab(s: SheetTabs, id: string): SheetTabs {
  if (s.temporary !== id) return s;
  return { ...s, pinned: [...s.pinned, id], temporary: null };
}

/** A pinned tab unpinned: it becomes the temporary tab (the one there was goes), active */
export function unpinTab(s: SheetTabs, id: string): SheetTabs {
  if (!s.pinned.includes(id)) return s;
  return { pinned: s.pinned.filter(p => p !== id), temporary: id, active: id };
}

/** A tab closed: the next one to its right is active, else the one to its left, else none */
export function closeTab(s: SheetTabs, id: string): SheetTabs {
  if (!hasTab(s, id)) return s;
  const order = tabOrder(s);
  const at = order.indexOf(id);
  const next: SheetTabs = {
    pinned: s.pinned.filter(p => p !== id),
    temporary: s.temporary === id ? null : s.temporary,
    active: s.active,
  };
  if (s.active !== id) return next;
  const after = order[at + 1] ?? order[at - 1] ?? null;
  return { ...next, active: after };
}

/** Every tab whose monitor `live` doesn't accept goes, as a close would take it */
export function pruneTabs(s: SheetTabs, live: (id: string) => boolean): SheetTabs {
  let next = s;
  for (const id of tabOrder(s)) if (!live(id)) next = closeTab(next, id);
  return next;
}

/**
 * The tabs of a sheet shown again from its stored pins: the pins whose monitors are there, in
 * their order, the first active; no temporary tab
 */
export function restoredTabs(pins: readonly string[], live: (id: string) => boolean): SheetTabs {
  const pinned = [...new Set(pins)].filter(live);
  return { pinned, temporary: null, active: pinned[0] ?? null };
}

export function sameTabs(a: SheetTabs, b: SheetTabs): boolean {
  return (
    a.temporary === b.temporary &&
    a.active === b.active &&
    a.pinned.length === b.pinned.length &&
    a.pinned.every((p, i) => p === b.pinned[i])
  );
}

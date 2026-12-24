/**
 * The monitor sidebar's tabs on one sheet (node-canvas/README.md, "The monitor sidebar"): pure functions over
 * `SheetTabs`, the state the sidebar store keeps per document sheet.
 * - The tabs are the pinned monitors, in the order they were pinned, then the one temporary tab
 *   (its title in italics), which a new choice replaces.
 * - Choosing one monitor (a selection of exactly one, or *Show in sidebar*) activates its pinned
 *   tab, or its temporary tab, or makes it the temporary tab.
 * - Pinning moves the temporary tab to the end of the pinned ones; unpinning makes a pinned tab
 *   the temporary one (replacing the one there was), active unless a lock holds another.
 * - Closing a tab activates the one to its right, else the one to its left, else none.
 * - A tab whose monitor is gone (deleted, or never there: a stored pin) is dropped as a close is.
 * - **The lock** keeps the view, as a pin keeps the tab: a selection on the canvas leaves a locked
 *   place's tabs alone (its owner doesn't pass it on). What's asked for by name still works, and
 *   the lock then holds the tab shown. The tab it holds is pinned, so that it stays and is stored;
 *   only an unpin leaves it on a temporary tab. With no tab left there's no lock.
 * - **An editor's tab** (`editorTab`) is a tool's own, for a node that isn't a monitor: it stands
 *   among the pinned ones from the start, and can't be unpinned. Its id has the node's in it, so
 *   it's never taken for a monitor's.
 */

/** Not in any stored pin: a pin's id has no colon (pin-entry.ts) */
const EDITOR = 'edit:';

/** The id of the tab that edits a node */
export const editorTab = (node: string): string => EDITOR + node;

/** The node a tab edits; null for a monitor's tab */
export const editedNode = (id: string): string | null =>
  id.startsWith(EDITOR) ? id.slice(EDITOR.length) : null;

export interface SheetTabs {
  /** The pinned monitors' ids, in pin order, with the editors' tabs among them */
  readonly pinned: readonly string[];
  /** The temporary tab's monitor, never a pinned one */
  readonly temporary: string | null;
  /** The active tab's monitor: a pinned one, the temporary one, or none */
  readonly active: string | null;
  /** The view shown stays whatever is selected; only with an active tab */
  readonly locked: boolean;
}

export const NO_TABS: SheetTabs = { pinned: [], temporary: null, active: null, locked: false };

/** The tabs in the strip's order */
export function tabOrder(s: SheetTabs): string[] {
  return s.temporary !== null ? [...s.pinned, s.temporary] : [...s.pinned];
}

export function hasTab(s: SheetTabs, id: string): boolean {
  return s.temporary === id || s.pinned.includes(id);
}

/** A lock with another tab shown: that tab is pinned, or with none the lock goes */
function hold(s: SheetTabs): SheetTabs {
  if (!s.locked) return s;
  if (s.active === null) return { ...s, locked: false };
  return pinTab(s, s.active);
}

/**
 * One monitor chosen: its pinned tab active, or it becomes (or stays) the temporary tab. A new
 * editor's tab is kept, and the temporary one stays
 */
export function chooseTab(s: SheetTabs, id: string): SheetTabs {
  if (s.pinned.includes(id) || s.temporary === id) {
    return s.active === id ? s : hold({ ...s, active: id });
  }
  if (editedNode(id) !== null) return { ...s, pinned: [...s.pinned, id], active: id };
  return hold({ ...s, temporary: id, active: id });
}

/** The view shown locked, its tab pinned; nothing to lock without a tab */
export function lockTabs(s: SheetTabs): SheetTabs {
  return s.locked || s.active === null ? s : hold({ ...s, locked: true });
}

/** The lock taken off: the tabs stay as they are until the next selection */
export function unlockTabs(s: SheetTabs): SheetTabs {
  return s.locked ? { ...s, locked: false } : s;
}

/** The temporary tab pinned: it goes to the end of the pinned tabs, and stays active if it was */
export function pinTab(s: SheetTabs, id: string): SheetTabs {
  if (s.temporary !== id) return s;
  return { ...s, pinned: [...s.pinned, id], temporary: null };
}

/**
 * A pinned tab unpinned: it becomes the temporary tab (the one there was goes), active. A lock on
 * another tab keeps that one shown, and pinned
 */
export function unpinTab(s: SheetTabs, id: string): SheetTabs {
  if (!s.pinned.includes(id) || editedNode(id) !== null) return s;
  const at = s.locked && s.active !== id ? hold(s) : { ...s, active: id };
  return { ...at, pinned: at.pinned.filter(p => p !== id), temporary: id };
}

/** A tab closed: the next one to its right is active, else the one to its left, else none */
export function closeTab(s: SheetTabs, id: string): SheetTabs {
  if (!hasTab(s, id)) return s;
  const order = tabOrder(s);
  const at = order.indexOf(id);
  const next: SheetTabs = {
    ...s,
    pinned: s.pinned.filter(p => p !== id),
    temporary: s.temporary === id ? null : s.temporary,
  };
  if (s.active !== id) return next;
  const after = order[at + 1] ?? order[at - 1] ?? null;
  return hold({ ...next, active: after });
}

/** Every tab whose monitor `live` doesn't accept goes, as a close would take it */
export function pruneTabs(s: SheetTabs, live: (id: string) => boolean): SheetTabs {
  let next = s;
  for (const id of tabOrder(s)) if (!live(id)) next = closeTab(next, id);
  return next;
}

/**
 * The tabs of a sheet shown again from its stored pins: the pins whose monitors are there, in
 * their order, the one the place was locked on active and locked, else the first; no temporary tab
 */
export function restoredTabs(
  pins: readonly string[],
  live: (id: string) => boolean,
  lockedOn?: string
): SheetTabs {
  const pinned = [...new Set(pins)].filter(live);
  const locked = lockedOn !== undefined && pinned.includes(lockedOn);
  return { pinned, temporary: null, active: locked ? lockedOn : (pinned[0] ?? null), locked };
}

/**
 * A sheet's stored tabs, and the ones made while they were read. What the reader asked for by name
 * meanwhile (`asked`) stays shown, a lock holding it; a selection followed meanwhile gives way to
 * a stored lock, which it would have been ignored by. `lock`: the reader's own choice of it
 */
export function mergedTabs(
  stored: SheetTabs,
  made: SheetTabs,
  asked: boolean,
  lock: boolean | undefined
): SheetTabs {
  const kept = stored.locked && !asked;
  const temporary =
    !kept && made.temporary !== null && !stored.pinned.includes(made.temporary)
      ? made.temporary
      : null;
  return hold({
    pinned: [...stored.pinned, ...made.pinned.filter(p => !stored.pinned.includes(p))],
    temporary,
    active: kept ? stored.active : (made.active ?? stored.active),
    locked: lock ?? stored.locked,
  });
}

export function sameTabs(a: SheetTabs, b: SheetTabs): boolean {
  return (
    a.temporary === b.temporary &&
    a.active === b.active &&
    a.locked === b.locked &&
    a.pinned.length === b.pinned.length &&
    a.pinned.every((p, i) => p === b.pinned[i])
  );
}

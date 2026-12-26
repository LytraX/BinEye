/**
 * A tab dragged (node-canvas/README.md, "Dragging a tab"): a press on it that moves far enough to be
 * a drag, followed in the strip's own window. The strip tells where the tab would go, and its owner
 * does it when the tab is let go there. Given up or let go elsewhere, nothing has changed.
 * A press that slips a little and is let go without having left its tab is a click all the same.
 * What is under the pointer is measured again at each move and whenever the tabs change, so what
 * another change takes away meanwhile is never dropped on.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import type { Point } from '@shared/domain/geometry';
import { dragCover } from '@ui/drag-cover';
import { ownerWindowOf } from '@ui/owner-window';
import { isDragFrom, isIn, trackPointer } from '@ui/pointer-session';
import { placeIn, scrollWay, type TabPlace } from './tab-place';

/** How fast a strip scrolls under a tab held near its end, in CSS px a millisecond */
const SCROLL_SPEED = 0.5;

/** What letting a tab go at a point does */
export interface TabDrop {
  /** The strip under the pointer, whose tabs it goes between */
  strip?: Element | null;
  /** Does it; `index` is the place among the strip's other tabs. None where the tab is already */
  drop?: (index: number) => void;
}

/** What takes a strip's tabs besides the strip: its owner shows what isn't between two tabs */
export interface TabDropZone {
  /** Asked while a tab is over the window; null where it can't go */
  over: (id: string, at: Point) => TabDrop | null;
  /** The drag is over, whatever came of it */
  end: () => void;
}

type Line = TabPlace['line'];
type Found = TabDrop & TabPlace;

/** A drag under way, as the strip draws it */
export interface DraggedTab {
  id: string;
  /** The tab's own element, which the ghost takes its size from */
  tab: HTMLElement;
  line: Line;
}

/** A press on a tab, a drag or not yet */
interface Held {
  id: string;
  at: Point;
  /** The page's cover, from when it's a drag */
  cover: HTMLElement | null;
  /** The pointer has been off the tab */
  away: boolean;
  /** Measures anew what is under the pointer */
  look: () => void;
  giveUp: () => void;
}

const sameLine = (a: Line, b: Line): boolean =>
  a?.x === b?.x && a?.top === b?.top && a?.height === b?.height;

/** The mouse's click that ends a drag isn't one on what is under it: the next press ends this */
function ignoreClick(win: Window): void {
  const stop = (e: MouseEvent) => {
    // One of the keys
    if (e.detail === 0) return;
    e.preventDefault();
    e.stopPropagation();
  };
  const over = () => {
    win.removeEventListener('click', stop, true);
    win.removeEventListener('mousedown', over, true);
  };
  win.addEventListener('click', stop, true);
  win.addEventListener('mousedown', over, true);
}

export function useTabDrag({
  listRef,
  rowRef,
  tabs,
  scope,
  zone,
  onMove,
  apply,
}: {
  listRef: RefObject<HTMLElement | null>;
  /** The strip with what is beside its tabs: past the last tab is still the strip's end */
  rowRef: RefObject<HTMLElement | null>;
  tabs: readonly { id: string }[];
  scope?: string;
  zone?: TabDropZone;
  /** Without it the tabs aren't dragged */
  onMove?: (id: string, index: number) => void;
  /** Runs the change a drop makes */
  apply: (id: string, change: () => void) => void;
}) {
  const [dragged, setDragged] = useState<DraggedTab | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const held = useRef<Held | null>(null);
  const latest = useRef({ zone, onMove, apply });
  latest.current = { zone, onMove, apply };

  const giveUp = () => held.current?.giveUp();
  // The tabs of another sheet or document can have the same ids
  useEffect(() => () => held.current?.giveUp(), [scope]);
  useLayoutEffect(() => {
    const drag = held.current;
    if (!drag) return;
    if (tabs.some(tab => tab.id === drag.id)) drag.look();
    else drag.giveUp();
  }, [tabs]);
  useLayoutEffect(() => paint(ghostRef.current, held.current?.at), [dragged]);

  const press = (e: ReactMouseEvent<HTMLElement>, id: string) => {
    const list = listRef.current;
    // React has a press in what the tab draws outside itself, such as a popover, on the tab too
    if (e.button !== 0 || !onMove || !list || !e.currentTarget.contains(e.target as Node)) return;
    giveUp();
    const tab = e.currentTarget;
    const win = ownerWindowOf(tab);
    const start = { clientX: e.clientX, clientY: e.clientY };
    let under: Element | null | undefined;
    let frame = 0;
    let before = 0;

    const find = (): Found | null => {
      const own = isIn(drag.at, rowRef.current)
        ? { strip: list, drop: (index: number) => latest.current.onMove?.(id, index) }
        : null;
      const { zone: other } = latest.current;
      const found: TabDrop | null = other ? other.over(id, drag.at) : own;
      if (!found?.strip) return found && { ...found, index: 0, line: null };
      const place = placeIn(found.strip, id, drag.at.x);
      return { ...found, ...place, drop: place.line ? found.drop : undefined };
    };
    const drag: Held = {
      id,
      at: { x: e.clientX, y: e.clientY },
      cover: null,
      away: false,
      look() {
        if (!drag.cover) return;
        // What the strip's end cuts off a tab isn't on the tab
        if (!isIn(drag.at, tab) || !isIn(drag.at, list)) drag.away = true;
        // Until then the release has to reach the tab, or the browser makes no click of it
        drag.cover.style.pointerEvents = drag.away ? '' : 'none';
        const found = find();
        under = found?.strip;
        drag.cover.style.cursor = found ? 'grabbing' : 'not-allowed';
        const line = found?.line ?? null;
        setDragged(was => (was && sameLine(was.line, line) ? was : { id, tab, line }));
        paint(ghostRef.current, drag.at);
      },
      giveUp() {
        stopTracking();
        finish();
      },
    };
    const scroll = (now: number) => {
      const passed = before ? now - before : 0;
      before = now;
      frame = win.requestAnimationFrame(scroll);
      // A slow click near the end isn't a drag: its tab stays under the pointer
      const way = under && drag.away ? scrollWay(under, drag.at.x) : 0;
      if (!under || !way) return;
      const was = under.scrollLeft;
      under.scrollLeft += way * passed * SCROLL_SPEED;
      if (under.scrollLeft !== was) drag.look();
    };
    const move = (now: MouseEvent) => {
      if (!drag.cover) {
        if (!isDragFrom(start, now)) return;
        drag.cover = dragCover(tab, 'grabbing');
        frame = win.requestAnimationFrame(scroll);
      }
      drag.at = { x: now.clientX, y: now.clientY };
      drag.look();
    };
    const finish = (click = false) => {
      if (held.current !== drag) return;
      held.current = null;
      win.cancelAnimationFrame(frame);
      if (!drag.cover) return;
      drag.cover.remove();
      setDragged(null);
      latest.current.zone?.end();
      if (!click) ignoreClick(win);
    };
    held.current = drag;
    const stopTracking = trackPointer(
      {
        onMove: move,
        onEnd(event) {
          const release = event.type === 'mouseup' && (event as MouseEvent).button === 0;
          // A flick can come without a move of its own
          if (release) move(event as MouseEvent);
          const found = release && drag.away ? find() : null;
          finish(release && !drag.away);
          if (found?.drop) latest.current.apply(id, () => found.drop?.(found.index));
        },
        onEscape() {
          if (!drag.cover) return false;
          finish();
          return true;
        },
      },
      () => undefined,
      win
    );
  };

  return { dragged, ghostRef, press, giveUp, isDragging: () => !!held.current?.cover };
}

/** The ghost put at the pointer, a little off it: what is under the pointer stays in sight */
function paint(ghost: HTMLElement | null, at: Point | undefined): void {
  if (ghost && at) ghost.style.transform = `translate(${at.x + 10}px, ${at.y + 10}px)`;
}

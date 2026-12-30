/**
 * Rows put in another order by their grip (UI.md, "Rows dragged by their grip"): the row held follows
 * the pointer in its list, the others slide out of its way, and it settles in the gap when it is let
 * go. Until then only `transform`s change, written on the rows themselves: React draws nothing of a
 * drag, and the list changes its order once, with every row already at its new place.
 */
import { useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { Point } from '@shared/domain/geometry';
import { ownerWindowOf } from '@ui/owner-window';
import { followGrip, zoomOf } from './grip-press';

/** On the row held, for its ground and its shadow: `lifted`, then `settling` */
const HELD = 'data-row-held';
const SLIDE = '150ms cubic-bezier(0.2, 0, 0, 1)';

/** A row's place in its list, in the list's own px: from its first row's top, scrolled or not */
export interface RowBox {
  top: number;
  height: number;
}

/**
 * The place of the row `from` when its top is dragged to `top`: past a neighbour whose middle its
 * edge has passed. The rows' own places decide, not where they have slid to, so a row on the edge
 * doesn't go to and fro
 */
export function placeOf(boxes: readonly RowBox[], from: number, top: number): number {
  const bottom = top + boxes[from].height;
  const middle = ({ top, height }: RowBox) => top + height / 2;
  const above = boxes.slice(0, from).filter(box => middle(box) <= top).length;
  const passed = boxes.slice(from + 1).filter(box => middle(box) < bottom).length;
  return above + passed;
}

/** How far each row is from its own place while the row `from` is at the place `to` */
export function slides(boxes: readonly RowBox[], from: number, to: number): number[] {
  const last = boxes.length - 1;
  const { top, height } = boxes[from];
  // The gap between two rows goes with the row
  const room = from < last ? boxes[from + 1].top - top : top + height - bottomOf(boxes[from - 1]);
  return boxes.map((box, i) => {
    if (i === from)
      return to > from ? bottomOf(boxes[to]) - bottomOf(box) : boxes[to].top - box.top;
    if (i > from && i <= to) return -room;
    return i < from && i >= to ? room : 0;
  });
}

const bottomOf = (box: RowBox | undefined): number => (box ? box.top + box.height : 0);

interface Held {
  /** The rows go back to what React drew, at once */
  letGo: () => void;
  /** A row that is settling is at its place now */
  hurry: () => void;
}

/**
 * `rows` is what the list draws: the drag is given up when it changes. `move` puts a row at an index
 * among the rows without it, in one change.
 */
export function useRowMove(
  listRef: RefObject<HTMLElement | null>,
  attribute: `data-${string}`,
  rows: unknown,
  move: (row: string, index: number) => void
): (row: string, event: ReactMouseEvent) => void {
  const latest = useRef(move);
  latest.current = move;
  const held = useRef<Held | null>(null);
  useLayoutEffect(() => () => held.current?.letGo(), [rows]);

  return (row, event) => {
    const list = listRef.current;
    if (!list || event.button !== 0) return;
    held.current?.hurry();
    const win = ownerWindowOf(list);
    const still = !!win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let at: Point = { x: event.clientX, y: event.clientY };
    let els: HTMLElement[] = [];
    let boxes: RowBox[] = [];
    let heights = '';
    let from = -1;
    let to = -1;
    /** From the row's top to the pointer, in the list's px */
    let grab: number | null = null;

    const pointer = () => (at.y - list.getBoundingClientRect().top) / zoomOf(list) + list.scrollTop;
    const heightsNow = () => els.map(el => el.offsetHeight).join();
    const put = (el: HTMLElement, y: number, sliding: boolean) => {
      el.style.transition = sliding && !still ? `transform ${SLIDE}, box-shadow ${SLIDE}` : 'none';
      el.style.transform = y ? `translateY(${y}px)` : '';
    };
    const measure = () => {
      els.forEach(el => put(el, 0, false));
      els = [...list.querySelectorAll<HTMLElement>(`:scope > [${attribute}]`)];
      from = els.findIndex(el => el.getAttribute(attribute) === row);
      const zoom = zoomOf(list);
      const top = list.getBoundingClientRect().top - list.scrollTop * zoom;
      boxes = els.map(el => {
        const rect = el.getBoundingClientRect();
        return { top: (rect.top - top) / zoom, height: rect.height / zoom };
      });
      heights = heightsNow();
    };
    const slide = () =>
      slides(boxes, from, to).forEach((y, i) => {
        if (i !== from) put(els[i], y, true);
      });
    const look = () => {
      const { height, top: own } = boxes[from];
      grab ??= pointer() - own;
      // In the list, and in the part of it that shows
      const first = Math.max(boxes[0].top, list.scrollTop);
      const last = Math.min(bottomOf(boxes[boxes.length - 1]), list.scrollTop + list.clientHeight);
      const top = Math.max(first, Math.min(pointer() - grab, last - height));
      put(els[from], top - own, false);
      const place = placeOf(boxes, from, top);
      if (place === to) return;
      to = place;
      slide();
    };

    const letGo = () => {
      if (held.current !== own) return;
      held.current = null;
      if (!settled) press.cancel();
      press.uncover();
      win.removeEventListener('keydown', hurry, true);
      win.removeEventListener('blur', hurry);
      for (const el of els) {
        el.style.transition = el.style.transform = '';
        el.removeAttribute(HELD);
      }
    };
    /** The rows slide to where they will be; then the list is what they show */
    let settled: (() => void) | null = null;
    const hurry = () => settled?.();
    const settle = (drop: boolean) => {
      if (!drop) to = from;
      settled = () => {
        letGo();
        settled = null;
        if (to !== from) flushSync(() => latest.current(row, to));
      };
      slide();
      put(els[from], slides(boxes, from, to)[from], true);
      els[from].setAttribute(HELD, 'settling');
      win.addEventListener('keydown', hurry, true);
      win.addEventListener('blur', hurry);
      const sliding = els.flatMap(el => el.getAnimations?.() ?? []);
      if (!sliding.length) return hurry();
      const mine = settled;
      void Promise.allSettled(sliding.map(one => one.finished)).then(() => {
        if (settled === mine) hurry();
      });
    };

    const press = followGrip(list, at, {
      look(now) {
        at = now;
        look();
      },
      frame() {
        if (heightsNow() === heights) return;
        measure();
        slide();
        look();
      },
      end: settle,
    });
    const own: Held = {
      letGo,
      hurry: () => (settled ? settled() : letGo()),
    };
    held.current = own;
    measure();
    if (from < 0) return letGo();
    to = from;
    els[from].setAttribute(HELD, 'lifted');
    look();
  };
}

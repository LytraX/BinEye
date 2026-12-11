import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import { ownerWindowOf } from '@ui/owner-window';

export interface RowDragBox {
  id: string;
  rect: DOMRect;
}

interface RowDrop<T> {
  target: T;
  edge: number;
  indent?: number;
  refused?: boolean;
}

/** Reorder rows by their grip, with a drop line, Escape cancellation and edge scrolling. */
export function useRowDrag<T>(
  listRef: RefObject<HTMLDivElement | null>,
  attribute: `data-${string}`,
  locate: (row: string, rows: RowDragBox[], point: { x: number; y: number }) => RowDrop<T> | null,
  drop: (row: string, target: T) => void
) {
  const [state, setState] = useState<{
    row: string;
    lineY: number | null;
    indent?: number;
    target?: T;
  } | null>(null);
  const current = useRef({ locate, drop });
  current.current = { locate, drop };
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  const start = (row: string, event: ReactMouseEvent) => {
    const list = listRef.current;
    if (!list || event.button !== 0) return;
    // The drag goes on in the list's own window (another window the app draws in)
    const win = ownerWindowOf(list);
    cancel.current?.();
    let target: RowDrop<T> | null = null;
    let point = { x: event.clientX, y: event.clientY };
    let frame = 0;
    setState({ row, lineY: null });
    const place = () => {
      const box = list.getBoundingClientRect();
      const zoom = box.height / list.offsetHeight || 1;
      const items = [...list.querySelectorAll<HTMLElement>(`:scope > [${attribute}]`)].map(el => ({
        id: el.getAttribute(attribute) ?? '',
        rect: el.getBoundingClientRect(),
      }));
      target = current.current.locate(row, items, point);
      setState({
        row,
        lineY: target && !target.refused ? (target.edge - box.top) / zoom + list.scrollTop : null,
        indent: target?.indent,
        target: target?.target,
      });
    };
    const scroll = () => {
      const r = list.getBoundingClientRect();
      const step = point.y < r.top + 16 ? -8 : point.y > r.bottom - 16 ? 8 : 0;
      const before = list.scrollTop;
      if (step) list.scrollTop += step;
      if (list.scrollTop !== before) place();
      frame = win.requestAnimationFrame(scroll);
    };
    const move = (e: MouseEvent) => {
      if (!(e.buttons & 1)) return finish(false);
      point = { x: e.clientX, y: e.clientY };
      place();
    };
    const up = (e: MouseEvent) => {
      e.stopPropagation();
      if (
        e.clientX < 0 ||
        e.clientY < 0 ||
        e.clientX >= win.innerWidth ||
        e.clientY >= win.innerHeight
      )
        return finish(false);
      point = { x: e.clientX, y: e.clientY };
      place();
      finish(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      finish(false);
    };
    const blur = () => finish(false);
    const finish = (apply: boolean) => {
      win.removeEventListener('mousemove', move, true);
      win.removeEventListener('mouseup', up, true);
      win.removeEventListener('keydown', key, true);
      win.removeEventListener('blur', blur);
      win.cancelAnimationFrame(frame);
      cancel.current = null;
      setState(null);
      if (apply && target) current.current.drop(row, target.target);
    };
    cancel.current = blur;
    win.addEventListener('mousemove', move, true);
    win.addEventListener('mouseup', up, true);
    win.addEventListener('keydown', key, true);
    win.addEventListener('blur', blur);
    frame = win.requestAnimationFrame(scroll);
  };
  return { state, start };
}

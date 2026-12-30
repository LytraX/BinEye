import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from 'react';
import type { Point } from '@shared/domain/geometry';
import { followGrip, zoomOf } from './grip-press';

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

/** The line's height: it lies in the list, also under the last row */
const LINE = 2;

/**
 * Rows dragged by their grip with a line where the row would go, for a list in which a drag decides
 * more than the order. Rows that only change their order move themselves: use-row-move.ts.
 * `rows` is what the list draws: the drag is given up when it changes.
 */
export function useRowDrag<T>(
  listRef: RefObject<HTMLDivElement | null>,
  attribute: `data-${string}`,
  rows: unknown,
  locate: (row: string, rows: RowDragBox[], point: Point) => RowDrop<T> | null,
  drop: (row: string, target: T) => void
) {
  const [state, setState] = useState<{
    row: string;
    lineY: number | null;
    indent?: number;
  } | null>(null);
  const current = useRef({ locate, drop });
  current.current = { locate, drop };
  const giveUp = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => giveUp.current?.(), [rows]);

  const start = (row: string, event: ReactMouseEvent) => {
    const list = listRef.current;
    if (!list || event.button !== 0) return;
    giveUp.current?.();
    let target: RowDrop<T> | null = null;
    const over = () => {
      giveUp.current = null;
      press.uncover();
      setState(null);
    };
    const press = followGrip(
      list,
      { x: event.clientX, y: event.clientY },
      {
        look(at) {
          const box = list.getBoundingClientRect();
          const items = [...list.querySelectorAll<HTMLElement>(`:scope > [${attribute}]`)].map(
            el => ({ id: el.getAttribute(attribute) ?? '', rect: el.getBoundingClientRect() })
          );
          target = current.current.locate(row, items, at);
          const y =
            target && !target.refused
              ? (target.edge - box.top) / zoomOf(list) + list.scrollTop
              : null;
          setState({
            row,
            lineY: y === null ? null : Math.min(y, list.scrollHeight - LINE),
            indent: target?.indent,
          });
        },
        end(dropped) {
          over();
          if (dropped && target) current.current.drop(row, target.target);
        },
      }
    );
    giveUp.current = () => {
      press.cancel();
      over();
    };
    setState({ row, lineY: null });
  };
  return { state, start };
}
